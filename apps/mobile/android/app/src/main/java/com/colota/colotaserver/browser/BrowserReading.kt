/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.browser

import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.keys.PasswordKeys
import com.Colota.colotaserver.keys.SeedKeys
import com.Colota.colotaserver.pairedClient
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.util.SecureStorageHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.Base64

/**
 * Lets a browser or a new phone read the history with the user's password: stores the account's seed wrapped with it
 * on the server.
 */
class BrowserReading(
    private val storage: SecureStorageHelper,
    private val keys: ColotaKeys,
    private val sync: ColotaSync,
    private val api: (baseUrl: String, token: String?) -> ColotaApi
) {

    /**
     * Stores the seed wrapped with [password], or returns null when this phone has no seed. Call it right after the
     * owner unlocked: it reads the seed first and throws `UserNotAuthenticatedException` outside the window, before
     * anything is sent. Throws when the seed is not the account's. Refused(409) is a password changed meanwhile.
     * Refused(403) is a wrong password or a phone that isn't the recording one; the screen shows both as a wrong
     * password.
     */
    suspend fun turnOn(password: String): Answer<Unit>? {
        val client = checkNotNull(storage.pairedClient(api)) { "Not paired" }
        val seed = keys.seed() ?: return null
        var derived: PasswordKeys? = null
        try {
            // Before the server took this phone it answers 403, which would read as a wrong password.
            val account = sync.account()?.takeIf { it.registered } ?: return Answer.Retry(0)
            // A wrapped seed of another account would lock the browser out with the right password.
            check(SeedKeys.matches(seed, account.keyCheck)) { "The seed is not the account's" }
            val email = when (val answer = client.device()) {
                is Answer.Ok -> answer.value.email
                is Answer.Refused -> return answer
                is Answer.RateLimited -> return answer
                is Answer.Retry -> return answer
            }
            val passwordKeys = withContext(Dispatchers.Default) { PasswordKeys.derive(password, email) }
            derived = passwordKeys
            val wrapped = passwordKeys.wrap(seed, Base64.getDecoder().decode(account.account))
            return client.storeWrappedKey(passwordKeys.login, wrapped)
        } finally {
            seed.fill(0)
            derived?.clear()
        }
    }
}
