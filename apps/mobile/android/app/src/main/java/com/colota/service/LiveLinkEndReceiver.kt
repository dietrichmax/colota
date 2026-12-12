/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.Colota.colotaserver.live.LiveSharing
import com.Colota.util.AppLogger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The tracking notification's Stop sharing: every live link stops at once, and the ends the server doesn't confirm
 * before the broadcast runs out go out with the service's next live pass.
 */
class LiveLinkEndReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "LiveLinkEndReceiver"
        private const val SERVER_WAIT_MS = 8_000L
    }

    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        val app = context.applicationContext
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        // Its own job: a request under way can't be cut short, so the broadcast only waits for it so long.
        val ending = scope.async { LiveSharing.of(app) { LocationForegroundService.refreshNotification(app) }.endAll() }
        scope.launch {
            try {
                withTimeoutOrNull(SERVER_WAIT_MS) { ending.await() }
            } catch (e: Exception) {
                AppLogger.e(TAG, "Ending the live links failed", e)
            } finally {
                pending.finish()
            }
        }
    }
}
