/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.takeover

import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.keys.PasswordKeys
import com.Colota.colotaserver.keys.SeedKeys
import com.Colota.colotaserver.pairedClient
import com.Colota.colotaserver.sync.ColotaState
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.util.AppLogger
import com.Colota.util.SecureStorageHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.util.Base64

/** The recovery words, or the seed the password unwrapped, are not the account's. */
class WrongSeed : Exception("The seed is not the account's")

/**
 * Takes over an account on a newly paired phone: gets the seed from the recovery words or from the wrapped seed with
 * the password, checks it against the account's key check, makes this phone the recording phone with the password and
 * reads the whole history onto the phone.
 */
class ColotaRestore(
    private val storage: SecureStorageHelper,
    private val keys: ColotaKeys,
    private val sync: ColotaSync,
    private val api: (baseUrl: String, token: String?) -> ColotaApi,
    private val now: () -> Long = { System.currentTimeMillis() / 1000 }
) {

    companion object {
        private const val TAG = "ColotaRestore"

        // Two restores at once would leave one's seed beside the other's sync state.
        internal val RESTORING = Mutex()
    }

    /**
     * Takes over the account with [password] and the seed behind [words], the 32 bytes of the recovery words, or
     * without them the seed the server holds wrapped with the password. Call it right after the owner unlocked: it
     * stores the seed before the switch and throws `UserNotAuthenticatedException` otherwise. Answers Refused(404) when
     * the account has no keys yet or, without words, no wrapped seed, Refused(403) for a wrong password and
     * Refused(409) for a password changed meanwhile. Throws [WrongSeed] when the seed is not the account's. A takeover
     * whose switch didn't go through is picked up by the next one with the same phone ID. Once the switch went through
     * it answers Ok, since the account records here: a history read that stops, or meets a block that doesn't check
     * out, goes on with the next sync.
     */
    suspend fun restore(words: ByteArray?, password: String): Answer<Unit> =
        withContext(Dispatchers.IO) { RESTORING.withLock { restoreAlone(words, password) } }

    private suspend fun restoreAlone(words: ByteArray?, password: String): Answer<Unit> {
        val pending = sync.account()
        check(pending == null || pending.takeover == ColotaState.TAKING_OVER) { "This phone has an account" }
        val client = checkNotNull(storage.pairedClient(api)) { "Not paired" }
        if (pending?.registered == true) return readHistory(client)
        // Points recorded from here on are this phone's and go up after the switch.
        val floor = sync.floor()
        val device = when (val answer = client.device()) {
            is Answer.Ok -> answer.value
            is Answer.Refused -> return answer
            is Answer.RateLimited -> return answer
            is Answer.Retry -> return answer
        }
        val account = device.account ?: return Answer.Refused(404)
        val keyCheck = when (val answer = client.account()) {
            is Answer.Ok -> answer.value.keyCheck
            is Answer.Refused -> return answer
            is Answer.RateLimited -> return answer
            is Answer.Retry -> return answer
        }
        val passwordKeys = withContext(Dispatchers.Default) { PasswordKeys.derive(password, device.email) }
        try {
            val seed = words ?: when (val answer = client.wrappedKey(passwordKeys.login)) {
                is Answer.Ok -> passwordKeys.unwrap(answer.value, decode(account)) ?: throw WrongSeed()
                is Answer.Refused -> return answer
                is Answer.RateLimited -> return answer
                is Answer.Retry -> return answer
            }
            try {
                if (!SeedKeys.matches(seed, keyCheck)) throw WrongSeed()
                keys.saveSeed(seed)
            } finally {
                if (words == null) seed.fill(0)
            }
            // A retry keeps the phone ID, so a switch whose answer got lost is answered 200.
            val phone = pending?.takeIf { it.account == account && it.keyCheck.contentEquals(keyCheck) }?.device
                ?: ColotaObjects.newId().also { sync.startTakeover(account, it, keyCheck, floor) }
            return when (val answer = client.switchPhone(passwordKeys.login, phone)) {
                is Answer.Ok -> {
                    sync.registered(phone)
                    readHistory(client)
                }
                else -> answer
            }
        } finally {
            passwordKeys.clear()
        }
    }

    private suspend fun readHistory(client: ColotaApi): Answer<Unit> {
        try {
            val read = sync.finishTakeover(client, now)
            if (read !is Answer.Ok) AppLogger.w(TAG, "The history read stopped: $read")
        } catch (e: HistoryMismatch) {
            AppLogger.e(TAG, "The account's history doesn't check out", e)
        }
        return Answer.Ok(Unit)
    }

    private fun decode(text: String) = Base64.getDecoder().decode(text)
}
