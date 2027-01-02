/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.maplayers

import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.pairedClient
import com.Colota.colotaserver.pairing.ColotaPairing
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_MAP_LAYER
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_MAP_LAYERS

/**
 * The maps the paired server's admins added for everyone, as JSON, null until this phone read them once, and the ID of
 * the one picked on this phone, null for the basemap.
 */
data class StoredLayers(val layers: String?, val picked: String?)

/** The server's map layers and this phone's pick, encrypted and out of backups, since an address can hold an API key. */
class MapLayers(
    private val storage: SecureStorageHelper,
    private val api: (baseUrl: String, token: String?) -> ColotaApi
) {

    fun stored() = StoredLayers(storage.getString(KEY_COLOTA_MAP_LAYERS), storage.getString(KEY_COLOTA_MAP_LAYER))

    fun pick(id: String?) = whilePaired(storage.getString(KEY_COLOTA_DEVICE_TOKEN)) {
        if (id == null) storage.commitRemove(listOf(KEY_COLOTA_MAP_LAYER))
        else storage.commitStrings(mapOf(KEY_COLOTA_MAP_LAYER to id))
    }

    /** Reads the layers from the server. Without an answer the ones read last stay. */
    suspend fun refresh() {
        val token = storage.getString(KEY_COLOTA_DEVICE_TOKEN)
        val answer = storage.pairedClient(api)?.mapLayers() ?: return
        val layers = when {
            answer is Answer.Ok -> answer.value
            // The server removed this phone, or it is too old to offer layers.
            answer == Answer.Refused(401) -> "[]"
            else -> return
        }
        whilePaired(token) { storage.commitStrings(mapOf(KEY_COLOTA_MAP_LAYERS to layers)) }
    }

    /** Unpairing holds the same lock, so nothing is written after it removed everything. */
    private fun whilePaired(token: String?, write: () -> Unit) = synchronized(ColotaPairing.CREATING) {
        if (token != null && token == storage.getString(KEY_COLOTA_DEVICE_TOKEN)) write()
    }
}
