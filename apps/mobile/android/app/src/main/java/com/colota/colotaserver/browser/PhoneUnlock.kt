/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.browser

import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.keys.SeedKeys
import com.Colota.colotaserver.pairedClient
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.util.SecureStorageHelper
import java.util.Base64

/**
 * Opens the history in a browser from this phone: seals the account's seed under the one-time key the browser's QR
 * code carries (FORMATS.md, Phone Unlock), so the server passes on an answer it can't open.
 */
class PhoneUnlock(
    private val storage: SecureStorageHelper,
    private val keys: ColotaKeys,
    private val sync: ColotaSync,
    private val api: (baseUrl: String, token: String?) -> ColotaApi
) {

    companion object {
        private val KEY = Regex("[A-Za-z0-9_-]{43}")
    }

    /** The name of the browser waiting on request [id], null when its session has none. */
    suspend fun browser(id: String): Answer<String?> =
        checkNotNull(storage.pairedClient(api)) { "Not paired" }.unlockRequest(id)

    /**
     * Sends the browser of request [id] the account's seed sealed under [key], the base64url one-time key from its QR
     * code, or returns null when this phone has no seed. Call it right after the owner unlocked: it reads the seed
     * first and throws `UserNotAuthenticatedException` outside the window, before anything is sent. Throws when the
     * seed is not the account's. Refused(404) is a code that expired, was answered or replaced meanwhile.
     */
    suspend fun answer(id: String, key: String): Answer<Unit>? {
        require(key.matches(KEY)) { "Not a one-time key" }
        val client = checkNotNull(storage.pairedClient(api)) { "Not paired" }
        val seed = keys.seed() ?: return null
        val browserKey = Base64.getUrlDecoder().decode(key)
        try {
            val account = sync.account()?.takeIf { it.registered } ?: return Answer.Retry(0)
            // The browser drops a seed of another account, so the owner would confirm for nothing.
            check(SeedKeys.matches(seed, account.keyCheck)) { "The seed is not the account's" }
            return client.answerUnlock(id, ColotaObjects.sealUnlock(id, browserKey, seed))
        } finally {
            seed.fill(0)
            browserKey.fill(0)
        }
    }
}
