/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import com.Colota.util.SecureStorageHelper
import java.security.MessageDigest
import java.util.Base64

/**
 * Opens the history in a browser from this phone: seals the recovery seed for the one-time key the browser's QR code
 * names (FORMATS.md, Phone Unlock), so the server passes on an answer it can't open.
 */
class PhoneUnlock(
    private val storage: SecureStorageHelper,
    private val keys: ColotaKeys,
    private val sync: ColotaSync,
    private val api: (baseUrl: String, token: String?) -> ColotaApi
) {

    companion object {
        private val KEY_HASH = Regex("[A-Za-z0-9_-]{43}")
    }

    /**
     * The name of the browser waiting on request [id], null when its session has none. [key] is the base64url SHA-256
     * of the browser's key from the QR code; the call throws when the server hands over another key.
     */
    suspend fun browser(id: String, key: String): Answer<String?> {
        val client = checkNotNull(storage.pairedClient(api)) { "Not paired" }
        return when (val answer = request(client, id, key)) {
            is Answer.Ok -> Answer.Ok(answer.value.browser)
            is Answer.Refused -> answer
            is Answer.RateLimited -> answer
            is Answer.Retry -> answer
        }
    }

    /**
     * Sends the browser of request [id] the recovery seed, or returns null when this phone has no recovery words. Call
     * it right after the owner unlocked: it reads the words first and throws `UserNotAuthenticatedException` outside
     * the window, before anything is sent. Throws when the words are not the account's or the server hands over another
     * key than [key] names. Refused(404) is a code that expired, was answered or replaced meanwhile.
     */
    suspend fun answer(id: String, key: String): Answer<Unit>? {
        val client = checkNotNull(storage.pairedClient(api)) { "Not paired" }
        val entropy = keys.words() ?: return null
        val seed = RecoveryWords.recoverySeed(entropy)
        try {
            val card = sync.registeredCard() ?: return Answer.Retry(0)
            // The browser drops a seed of other words, so the owner would confirm for nothing.
            check(ColotaObjects.readerPublic(seed).contentEquals(Base64.getDecoder().decode(card.recovery))) {
                "The recovery words are not the account's"
            }
            val browserKey = when (val answer = request(client, id, key)) {
                is Answer.Ok -> answer.value.publicKey
                is Answer.Refused -> return answer
                is Answer.RateLimited -> return answer
                is Answer.Retry -> return answer
            }
            return client.answerUnlock(id, ColotaObjects.sealUnlock(id, browserKey, seed))
        } finally {
            entropy.fill(0)
            seed.fill(0)
        }
    }

    private suspend fun request(client: ColotaApi, id: String, key: String): Answer<UnlockRequest> {
        require(key.matches(KEY_HASH)) { "Not a key hash" }
        val answer = client.unlockRequest(id)
        if (answer is Answer.Ok) {
            val hash = MessageDigest.getInstance("SHA-256").digest(answer.value.publicKey)
            check(hash.contentEquals(Base64.getUrlDecoder().decode(key))) { "The server handed over another key" }
        }
        return answer
    }
}
