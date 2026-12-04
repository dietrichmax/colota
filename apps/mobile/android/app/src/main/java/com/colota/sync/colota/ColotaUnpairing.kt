/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import kotlinx.coroutines.sync.withLock

/**
 * Ends this phone's pairing with a Colota Server. Unpairing removes everything of it here, the recovery words included,
 * so no phone can take over the account with this one's copy of them.
 */
class ColotaUnpairing(
    private val storage: SecureStorageHelper,
    private val keys: ColotaKeys,
    private val sync: ColotaSync,
    private val api: (baseUrl: String, token: String?) -> ColotaApi
) {

    /** Whether the server no longer knows this phone's token: the owner removed it or another phone took over. */
    suspend fun removed(): Answer<Boolean> {
        val url = checkNotNull(storage.getString(KEY_COLOTA_SERVER_URL)) { "Not paired" }
        return when (val answer = api(url, storage.getString(KEY_COLOTA_DEVICE_TOKEN)).device()) {
            is Answer.Ok -> Answer.Ok(false)
            is Answer.Refused -> if (answer.status == 401) Answer.Ok(true) else answer
            is Answer.RateLimited -> answer
            is Answer.Retry -> answer
        }
    }

    /**
     * Removes this phone on the server, then everything here whatever it answered, so a server that is gone can't keep
     * the phone paired. Returns whether the server confirmed; if not, the phone stays listed there until the owner
     * removes it. The token goes last, so a phone stopped halfway is still paired and can unpair again. It waits for a
     * takeover or an account creation under way, which would write keys and a sync state after the wipe.
     */
    suspend fun unpair(): Boolean = ColotaRestore.RESTORING.withLock {
        val url = storage.getString(KEY_COLOTA_SERVER_URL)
        val token = storage.getString(KEY_COLOTA_DEVICE_TOKEN)
        val answer = if (url != null && token != null) api(url, token).unpair() else Answer.Ok(Unit)
        synchronized(ColotaPairing.CREATING) {
            sync.forget()
            keys.clear()
            storage.commitRemove(listOf(KEY_COLOTA_DEVICE_TOKEN, KEY_COLOTA_SERVER_URL))
        }
        answer is Answer.Ok || answer == Answer.Refused(401)
    }
}
