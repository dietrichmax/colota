/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.pairing

import com.Colota.BuildConfig
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.live.LiveLinks
import com.Colota.colotaserver.pairedClient
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.colotaserver.takeover.ColotaRestore
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_LIVE_LINKS
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_MAP_LAYER
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_MAP_LAYERS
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

    /**
     * REMOVED when the server no longer knows this phone's token: the owner removed it or another phone took over.
     * OUTDATED when the server asks for a newer app than this one.
     */
    enum class State { PAIRED, REMOVED, OUTDATED }

    /** [email] is the account this phone is paired with, null once the server no longer knows the phone. */
    data class Pairing(val state: State, val email: String?)

    suspend fun state(version: Int = BuildConfig.VERSION_CODE): Answer<Pairing> {
        val client = checkNotNull(storage.pairedClient(api)) { "Not paired" }
        return when (val answer = client.device()) {
            is Answer.Ok -> Answer.Ok(
                Pairing(if (version < answer.value.minApp) State.OUTDATED else State.PAIRED, answer.value.email)
            )
            is Answer.Refused -> if (answer.status == 401) Answer.Ok(Pairing(State.REMOVED, null)) else answer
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
        val answer = storage.pairedClient(api)?.unpair() ?: Answer.Ok(Unit)
        synchronized(ColotaPairing.CREATING) {
            sync.forget()
            keys.clear()
            synchronized(LiveLinks.lock) {
                storage.commitRemove(
                    listOf(
                        KEY_COLOTA_LIVE_LINKS, KEY_COLOTA_MAP_LAYERS, KEY_COLOTA_MAP_LAYER, KEY_COLOTA_DEVICE_TOKEN,
                        KEY_COLOTA_SERVER_URL
                    )
                )
            }
        }
        answer is Answer.Ok || answer == Answer.Refused(401)
    }
}
