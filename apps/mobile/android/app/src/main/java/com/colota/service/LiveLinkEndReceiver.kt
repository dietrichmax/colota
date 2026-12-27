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
import kotlinx.coroutines.launch

/** The tracking notification's Stop sharing: every live link stops at once. */
class LiveLinkEndReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "LiveLinkEndReceiver"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        val app = context.applicationContext
        CoroutineScope(Dispatchers.IO).launch {
            try {
                LiveSharing.of(app) { LocationForegroundService.refreshNotification(app) }.endAll()
            } catch (e: Exception) {
                AppLogger.e(TAG, "Ending the live links failed", e)
            } finally {
                pending.finish()
            }
        }
    }
}
