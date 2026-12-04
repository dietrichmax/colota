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
    private val api: (baseUrl: String, token: String?) -> ColotaApi,
    private val now: () -> Long = { System.currentTimeMillis() / 1000 }
) {

    /**
     * Resolves with the time it turned on, or null when this phone has no recovery words. Call it right after the owner
     * unlocked: it reads the words first and throws `UserNotAuthenticatedException` outside the window, before anything
     * is sent. Refused(403) is a wrong password, Refused(409) a password changed meanwhile.
     */
    suspend fun turnOn(password: String): Answer<Long>? {
        val client = checkNotNull(storage.pairedClient(api)) { "Not paired" }
        val entropy = keys.words() ?: return null
        // Before the server took the card it answers 403, which would read as a wrong password.
        val card = sync.registeredCard() ?: return Answer.Retry(0)
        val email = when (val answer = client.device()) {
            is Answer.Ok -> answer.value.email
            is Answer.Refused -> return answer
            is Answer.RateLimited -> return answer
            is Answer.Retry -> return answer
        }
        val password = withContext(Dispatchers.Default) { PasswordKeys.derive(password, email) }
        val wrapped = password.wrap(RecoveryWords.recoverySeed(entropy), Base64.getDecoder().decode(card.account))
        return when (val answer = client.storeWrappedKey(password.login, wrapped)) {
            is Answer.Ok -> Answer.Ok(now().also { sync.markWrapped(card.account, it) })
            is Answer.Refused -> answer
            is Answer.RateLimited -> answer
            is Answer.Retry -> answer
        }
    }
}
