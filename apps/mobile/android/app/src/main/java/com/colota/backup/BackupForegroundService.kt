/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.backup

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.Colota.util.AppLanguage
import com.Colota.R
import com.Colota.util.AppLogger

// Notification-only shell; work stays in BackupServiceModule's coroutine to keep the password CharArray on heap.
class BackupForegroundService : Service() {

    companion object {
        private const val TAG = "BackupForegroundService"
        private const val CHANNEL_ID = "backup_restore"
        private const val NOTIFICATION_ID = 9201
        private const val EXTRA_MESSAGE = "message"
        private const val ACTION_STOP = "com.Colota.BACKUP_STOP"

        // Must be called from Main (Android 12+ rejects background FGS starts).
        // Throws on rejection so the caller can abort rather than risk a mid-op kill.
        fun start(context: Context, message: String) {
            val intent = Intent(context, BackupForegroundService::class.java).apply {
                putExtra(EXTRA_MESSAGE, message)
            }
            try {
                ContextCompat.startForegroundService(context, intent)
            } catch (e: Exception) {
                AppLogger.e(TAG, "FGS start denied: ${e.message}")
                throw IllegalStateException(
                    "Cannot start backup service. Bring the app to the foreground and try again.",
                    e,
                )
            }
        }

        // Queued behind the start: Android kills the app when stopService lands before startForeground.
        fun stop(context: Context) {
            try {
                context.startService(Intent(context, BackupForegroundService::class.java).setAction(ACTION_STOP))
            } catch (e: Exception) {
                AppLogger.w(TAG, "Stop failed: ${e.message}")
            }
        }
    }

    private val strings: Context get() = AppLanguage.context(this)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // A null intent is a system restart with no work to do.
        if (intent == null || intent.action == ACTION_STOP) {
            stopSelf(startId)
            return START_NOT_STICKY
        }

        ensureChannel()
        val message = intent.getStringExtra(EXTRA_MESSAGE) ?: strings.getString(R.string.backup_working)
        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_save)
            .setContentTitle(strings.getString(R.string.backup_title))
            .setContentText(message)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()

        try {
            // API 34+ enforces shortService (3-min cap, no extra permission); pre-34 tolerates a typeless start.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE,
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (e: Exception) {
            AppLogger.w(TAG, "startForeground denied; service runs as background: ${e.message}")
        }
        return START_NOT_STICKY
    }

    // shortService 3-min cap. API 35+ (startId, fgsType) overload's default impl delegates here.
    override fun onTimeout(startId: Int) {
        AppLogger.w(TAG, "shortService timeout reached; backup/restore stopping")
        stopSelf(startId)
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_ID,
            strings.getString(R.string.channel_backup),
            NotificationManager.IMPORTANCE_LOW,
        ).apply { description = strings.getString(R.string.channel_backup_description) }
        nm.createNotificationChannel(channel)
    }
}
