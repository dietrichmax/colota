/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import com.Colota.util.SecureStorageHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.Base64

/**
 * Lets a browser read the history with the user's password: stores the recovery seed wrapped with it on the server.
 * The password opens only the recovery seed, never the root key, so a new phone still needs the words.
 */
class BrowserReading(
    private val storage: SecureStorageHelper,
    private val keys: ColotaKeys,
    private val sync: ColotaSync,
    private val api: (baseUrl: String, token: String?) -> ColotaApi
) {

    /**
     * Whether the server holds the recovery key wrapped with the password, false until this phone stores it and again
     * after a password reset; null before the server took the card, when it can't hold one.
     */
    suspend fun stored(): Answer<Boolean>? {
        val client = checkNotNull(storage.pairedClient(api)) { "Not paired" }
        sync.registeredCard() ?: return null
        return when (val answer = client.account()) {
            is Answer.Ok -> Answer.Ok(answer.value.wrappedKey)
            is Answer.Refused -> answer
            is Answer.RateLimited -> answer
            is Answer.Retry -> answer
        }
    }

    /**
     * Stores the recovery key wrapped with [password], or returns null when this phone has no recovery words. Call it
     * right after the owner unlocked: it reads the words first and throws `UserNotAuthenticatedException` outside the
     * window, before anything is sent. Throws when the words are not the account's. Refused(409) is a password changed
     * meanwhile. Refused(403) is a wrong password or a phone that isn't the recording one; the screen shows both as a
     * wrong password.
     */
    suspend fun turnOn(password: String): Answer<Unit>? {
        val client = checkNotNull(storage.pairedClient(api)) { "Not paired" }
        val entropy = keys.words() ?: return null
        val seed = RecoveryWords.recoverySeed(entropy)
        var derived: PasswordKeys? = null
        try {
            // Before the server took the card it answers 403, which would read as a wrong password.
            val card = sync.registeredCard() ?: return Answer.Retry(0)
            // A wrapped seed of other words would lock the browser out with the right password.
            check(ColotaObjects.readerPublic(seed).contentEquals(Base64.getDecoder().decode(card.recovery))) {
                "The recovery words are not the account's"
            }
            val email = when (val answer = client.device()) {
                is Answer.Ok -> answer.value.email
                is Answer.Refused -> return answer
                is Answer.RateLimited -> return answer
                is Answer.Retry -> return answer
            }
            val passwordKeys = withContext(Dispatchers.Default) { PasswordKeys.derive(password, email) }
            derived = passwordKeys
            val wrapped = passwordKeys.wrap(seed, Base64.getDecoder().decode(card.account))
            return client.storeWrappedKey(passwordKeys.login, wrapped)
        } finally {
            entropy.fill(0)
            seed.fill(0)
            derived?.clear()
        }
    }
}
