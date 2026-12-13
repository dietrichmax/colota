/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.bridge

import android.content.Context
import com.Colota.data.DatabaseHelper
import com.Colota.network.NetworkMonitor
import com.Colota.network.SyncConditions
import com.Colota.service.ServiceConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume

/** Whether the settings let a sync started from a screen use the connection now, as the service's passes decide it. */
internal class SyncGate(private val network: NetworkMonitor, private val config: () -> ServiceConfig) {

    companion object {
        fun of(context: Context) = SyncGate(NetworkMonitor(context)) {
            ServiceConfig.fromDatabase(DatabaseHelper.getInstance(context))
        }
    }

    suspend fun allows(): Boolean {
        val config = withContext(Dispatchers.IO) { config() }
        if (config.isOfflineMode || !network.isNetworkAvailable()) return false
        return SyncConditions.met(config.syncCondition, network) {
            config.syncSsid.isNotBlank() && connectedSsid().equals(config.syncSsid, ignoreCase = true)
        }
    }

    fun release() = network.destroy()

    // A one-shot read, since only the service tracks the name while its sync condition needs it.
    private suspend fun connectedSsid(): String = suspendCancellableCoroutine { continuation ->
        network.readSsidOnce { if (continuation.isActive) continuation.resume(it) }
    }
}
