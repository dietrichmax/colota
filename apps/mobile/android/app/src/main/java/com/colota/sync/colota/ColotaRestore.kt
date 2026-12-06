/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import com.Colota.util.SecureStorageHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import java.security.SecureRandom
import java.util.Base64

/**
 * Takes over an account on a newly paired phone with its recovery words: checks every card against the words, reads
 * and checks the whole history with the recovery key and keeps its points on the phone, then switches the account to
 * a new card of this phone.
 */
class ColotaRestore(
    private val storage: SecureStorageHelper,
    private val keys: ColotaKeys,
    private val sync: ColotaSync,
    private val api: (baseUrl: String, token: String?) -> ColotaApi,
    private val now: () -> Long = { System.currentTimeMillis() / 1000 }
) {

    companion object {
        // The server allows a read grant an hour ahead of its clock; the rest is room for a phone clock ahead of it.
        private const val GRANT_SECONDS = 30 * 60L
        // Each 409 means another phone switched or the history changed while this phone read it.
        internal const val SWITCH_ATTEMPTS = 3
        // Two restores at once would leave one's card beside the other's phone keys.
        internal val RESTORING = Mutex()
    }

    private val random = SecureRandom()

    private inner class Account(
        val client: ColotaApi,
        val id: String,
        val device: String,
        entropy: ByteArray,
        val floor: ColotaSync.Floor
    ) {
        val rootSeed = RecoveryWords.rootSeed(entropy)
        val recoverySeed = RecoveryWords.recoverySeed(entropy)
        val root = Ed25519PrivateKeyParameters(rootSeed, 0).generatePublicKey().encoded
        val recovery = base64(ColotaObjects.readerPublic(recoverySeed))
        val check = HistoryCheck(account = id, root = root, recovery = recovery, recoverySeed = recoverySeed)
    }

    /**
     * Restores the account behind [entropy], the 32 bytes of the recovery words. Call it right after the owner
     * unlocked: it stores the words first and throws `UserNotAuthenticatedException` otherwise. Answers Refused(404)
     * when the account has no keys yet, Refused(400) when the words are not the account's (or the phone's clock is
     * half an hour off) and Refused(409) when the history kept changing, as it does while the old phone still uploads.
     * Throws [HistoryMismatch] when the server's cards or blocks don't check out. A restore that didn't finish is
     * picked up by the next one, with the same card if the account didn't move on.
     */
    suspend fun restore(entropy: ByteArray): Answer<Unit> =
        withContext(Dispatchers.IO) { RESTORING.withLock { restoreAlone(entropy) } }

    private suspend fun restoreAlone(entropy: ByteArray): Answer<Unit> {
        check(!sync.started() || sync.pendingSwitch() != null) { "This phone has an account" }
        // Points recorded from here on are this phone's and go up after the switch.
        val floor = sync.floor()
        val client = checkNotNull(storage.pairedClient(api)) { "Not paired" }
        keys.saveWords(entropy)
        val device = when (val answer = client.device()) {
            is Answer.Ok -> answer.value
            is Answer.Refused -> return answer
            is Answer.RateLimited -> return answer
            is Answer.Retry -> return answer
        }
        val id = device.account ?: return Answer.Refused(404)
        val account = Account(client, id, device.id, entropy, floor)
        repeat(SWITCH_ATTEMPTS) {
            when (val answer = attempt(account)) {
                is Answer.Refused -> if (answer.status != 409) return answer
                else -> return answer
            }
        }
        return Answer.Refused(409)
    }

    private suspend fun attempt(account: Account): Answer<Unit> {
        allowReading(account).let { if (it !is Answer.Ok) return it }
        val info = when (val answer = account.client.account()) {
            is Answer.Ok -> answer.value
            is Answer.Refused -> return answer
            is Answer.RateLimited -> return answer
            is Answer.Retry -> return answer
        }
        val cards = account.check.cards(info)
        val pending = sync.pendingSwitch()
        if (pending != null && info.cards.last().contentEquals(pending.second)) {
            // The server took this card before, and its answer got lost.
            sync.registered(pending.second)
            return Answer.Ok(Unit)
        }
        val history = when (val answer = history(account, info, cards)) {
            is Answer.Ok -> answer.value
            is Answer.Refused -> return answer
            is Answer.RateLimited -> return answer
            is Answer.Retry -> return answer
        }
        val (card, cardBytes) = pending?.takeIf { it.first.generation == info.generation + 1 && ownedByPhone(it.first) }
            ?: newCard(account, info.generation + 1)
        val sign = checkNotNull(keys.phone()) { "No phone keys" }.sign
        sync.keepSwitchCopies(card, kemCopies(card, sign, history))
        val adoptions = history.map { (day, read) -> ColotaObjects.adoption(card, day, read.hashes, sign) }
        return when (val answer = account.client.switchPhone(cardBytes, adoptions)) {
            is Answer.Ok -> Answer.Ok(Unit).also { sync.registered(cardBytes) }
            else -> answer
        }
    }

    private suspend fun allowReading(account: Account): Answer<Unit> {
        val request = ColotaObjects.readRequest(account.id, account.device, now() + GRANT_SECONDS, account.rootSeed)
        return account.client.allowReading(request)
    }

    /** A day's block hashes and the day keys of its blocks by key ID. */
    private class ReadDay(val hashes: List<String>, val keys: Map<String, ReadKey>)

    /**
     * Every day with blocks, each day checked by [HistoryCheck.day] and its points kept on the phone block by block,
     * so a long history never sits in memory whole.
     */
    private suspend fun history(
        account: Account,
        info: AccountInfo,
        cards: Map<Int, Card>
    ): Answer<Map<Int, ReadDay>> {
        val history = mutableMapOf<Int, ReadDay>()
        var from = info.firstDay ?: return Answer.Ok(history)
        val to = info.lastDay ?: throw HistoryMismatch("No last day")
        while (true) {
            var answer = account.client.days(from, to, blocks = true)
            if (answer is Answer.Refused && answer.status == 403) {
                // The read grant ran out during a long history.
                when (val grant = allowReading(account)) {
                    is Answer.Ok -> Unit
                    is Answer.Refused -> return grant
                    is Answer.RateLimited -> return grant
                    is Answer.Retry -> return grant
                }
                answer = account.client.days(from, to, blocks = true)
            }
            val page = when (answer) {
                is Answer.Ok -> answer.value
                is Answer.Refused -> return answer
                is Answer.RateLimited -> return answer
                is Answer.Retry -> return answer
            }
            account.check.copies(page.days, cards)
            for (day in page.days) {
                // A day can hold key copies whose blocks aren't stored yet; only days with blocks are adopted.
                val keys = account.check.day(day, info.generation, cards) { sync.takeHistory(day.day, it, now()) }
                if (day.inventory.isNotEmpty()) history[day.day] = ReadDay(day.inventory.map { it.hash }, keys)
            }
            from = page.next ?: return Answer.Ok(history)
        }
    }

    /**
     * A card of [generation] for new keys of this phone, kept with the sync state before it is sent, so a lost answer
     * can be sent again with the same bytes.
     */
    private fun newCard(account: Account, generation: Int): Pair<Card, ByteArray> {
        val phone = PhoneKeys(randomBytes(32), randomBytes(32))
        keys.savePhone(phone)
        val card = Card(
            account = account.id,
            device = base64(randomBytes(16)),
            generation = generation,
            root = base64(account.root),
            recovery = account.recovery,
            kem = phone.kemPublic(),
            sign = phone.signPublic()
        )
        val bytes = card.signed(account.rootSeed)
        sync.startSwitch(card, bytes, account.floor)
        return card to bytes
    }

    /**
     * One copy of every day key read for the new card's `kem`, so the phone reads those days without the words. It
     * names the day the key's other copies name, since a month key serves many days and the server keeps one day.
     */
    private fun kemCopies(card: Card, sign: ByteArray, history: Map<Int, ReadDay>) =
        history.values.flatMap { it.keys.entries }.distinctBy { it.key }.map { (id, key) ->
            val copy = DayBlocks.keyCopy(card, key.day, DayKey(id, key.bytes), sign, card.kem)
            ColotaOutbox.Copy(id, card.kem, key.day, copy)
        }

    private fun ownedByPhone(card: Card) = keys.phone()?.owns(card) == true

    private fun randomBytes(size: Int) = ByteArray(size).also(random::nextBytes)

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
}
