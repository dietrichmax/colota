/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import java.security.SecureRandom
import java.util.Base64

/** The server's history doesn't match what the recovery words and the account's cards allow. */
class HistoryMismatch(message: String) : Exception(message)

/**
 * Takes over an account on a newly paired phone with its recovery words: checks every card against the words, reads
 * and checks the whole history with the recovery key, then switches the account to a new card of this phone.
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
        private val RESTORING = Mutex()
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
        val url = checkNotNull(storage.getString(KEY_COLOTA_SERVER_URL)) { "Not paired" }
        keys.saveWords(entropy)
        val client = api(url, storage.getString(KEY_COLOTA_DEVICE_TOKEN))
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
        val cards = cards(info, account)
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
        val adoptions = history.map { (day, hashes) -> ColotaObjects.adoption(card, day, hashes, sign) }
        return when (val answer = account.client.switchPhone(cardBytes, adoptions)) {
            is Answer.Ok -> Answer.Ok(Unit).also { sync.registered(cardBytes) }
            else -> answer
        }
    }

    private suspend fun allowReading(account: Account): Answer<Unit> {
        val request = ColotaObjects.readRequest(account.id, account.device, now() + GRANT_SECONDS, account.rootSeed)
        return account.client.allowReading(request)
    }

    /** The account's cards by generation, each signed by the words' root key and naming the words' keys. */
    private fun cards(info: AccountInfo, account: Account): Map<Int, Card> {
        if (info.generation < 1 || info.cards.size != info.generation) throw HistoryMismatch("Cards missing")
        return info.cards.withIndex().associate { (index, bytes) ->
            val card = Card.verify(bytes, account.root) ?: throw HistoryMismatch("A card isn't signed by the words")
            val ours = card.account == account.id && card.root == base64(account.root) &&
                card.recovery == account.recovery
            if (!ours || card.generation != index + 1) throw HistoryMismatch("A card is for another account")
            card.generation to card
        }
    }

    /**
     * Every day with blocks and the hashes of its blocks, each block signed by its card's phone, opened with a
     * recovery copy and, from an older generation, adopted by the current card.
     */
    private suspend fun history(
        account: Account,
        info: AccountInfo,
        cards: Map<Int, Card>
    ): Answer<Map<Int, List<String>>> {
        val history = mutableMapOf<Int, List<String>>()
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
            for (day in page.days) {
                // A day can hold key copies whose blocks aren't stored yet; only days with blocks are adopted.
                val hashes = checkDay(day, account, info.generation, cards)
                if (hashes.isNotEmpty()) history[day.day] = hashes
            }
            from = page.next ?: return Answer.Ok(history)
        }
    }

    private fun checkDay(day: StoredDay, account: Account, generation: Int, cards: Map<Int, Card>): List<String> {
        val dayKeys = mutableMapOf<String, ByteArray>()
        for (bytes in day.keyCopies) {
            val (card, opened) = cards.values.firstNotNullOfOrNull { card ->
                ColotaObjects.openKeyCopy(bytes, decode(card.sign), account.recoverySeed)?.let { card to it }
            } ?: throw HistoryMismatch("A key copy doesn't open with the recovery key")
            val (copy, key) = opened
            val ours = copy.account == account.id && copy.device == card.device && copy.generation == card.generation
            if (!ours || copy.day != day.day) {
                throw HistoryMismatch("A key copy is for another day")
            }
            dayKeys[copy.key] = key
        }
        val adopted = day.adoption?.let { adoption ->
            ColotaObjects.adoptedBlocks(adoption, cards.getValue(generation), day.day)
                ?: throw HistoryMismatch("An adoption isn't signed by the current phone")
        }.orEmpty()
        return day.inventory.map { entry ->
            val bytes = entry.block ?: throw HistoryMismatch("A block was not sent")
            val card = cards[entry.generation] ?: throw HistoryMismatch("A block has no card")
            if (ColotaObjects.hash(bytes) != entry.hash) throw HistoryMismatch("A block doesn't match its hash")
            val (header) = ColotaObjects.openBlock(bytes, decode(card.sign), dayKeys::get)
                ?: throw HistoryMismatch("A block doesn't open")
            val matches = header.account == account.id && header.device == card.device &&
                header.generation == entry.generation && header.day == day.day && header.series == entry.series &&
                header.first == entry.first && header.last == entry.last && header.key == entry.key
            if (!matches) throw HistoryMismatch("A block doesn't match its listing")
            // Only the current phone vouches for blocks of earlier phones, which a server could bring back.
            if (entry.generation < generation && entry.hash !in adopted) throw HistoryMismatch("A block isn't adopted")
            entry.hash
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

    private fun ownedByPhone(card: Card) = keys.phone()?.owns(card) == true

    private fun randomBytes(size: Int) = ByteArray(size).also(random::nextBytes)

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    private fun decode(text: String) = Base64.getDecoder().decode(text)
}
