/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.service

import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import com.Colota.bridge.LocationServiceModule
import com.Colota.colotaserver.status.StatusWorker
import com.Colota.data.DatabaseHelper
import com.Colota.data.SettingsKeys
import com.Colota.util.AppLogger
import com.Colota.util.DeviceInfoHelper

/**
 * Periodic check that the service the user asked for is actually alive.
 *
 * A killed service leaves no in-process guard behind, so this runs out of process. The alarm
 * grants the power allowlist but not the foreground-service background-start exemption, so the
 * direct restart only succeeds when the app is exempt from battery optimisation. Otherwise the
 * user gets a notification that recovers tracking when they tap it.
 */
class TrackingWatchdogReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        try {
            val dbHelper = DatabaseHelper.getInstance(context)
            val wanted = dbHelper.getSetting(SettingsKeys.TRACKING_ENABLED, "false") == "true"
            if (!wanted) {
                AppLogger.d(TAG, "Tracking not wanted - watchdog disarmed")
                return
            }

            if (LocationForegroundService.isStarted) {
                AppLogger.d(TAG, "Service is running")
                TrackingWatchdogScheduler.schedule(context)
                return
            }

            if (!DeviceInfoHelper(context).hasLocationPermission()) {
                AppLogger.w(TAG, "Service is down but location permission is missing - turning tracking off")
                stopForMissingPermission(context, dbHelper)
                return
            }

            if (LocationForegroundService.isRunning) {
                AppLogger.w(TAG, "Service was created but never started - starting it")
            } else {
                AppLogger.w(TAG, "Tracking wanted but the service is not running - restarting")
            }
            try {
                LocationForegroundService.startTracking(context, dbHelper, "Restarted by watchdog")
            } catch (e: Exception) {
                AppLogger.e(TAG, "Watchdog restart failed (${e.javaClass.simpleName})", e)
                // Tracking can run with notifications denied, so the tap-to-resume fallback
                // is not always available. Say so rather than assume the user was told.
                if (canPromptToResume(context)) {
                    notifyStopped(context, NotificationHelper.StopReason.KILLED)
                } else {
                    AppLogger.w(TAG, "Cannot prompt to resume either - notifications are denied")
                }
            }
            TrackingWatchdogScheduler.schedule(context)
        } catch (e: Exception) {
            // A tick can land mid-restore, when the database is deliberately gated.
            AppLogger.e(TAG, "Watchdog tick failed", e)
        }
    }

    /** Not left to the service, since Android can refuse to start it from here. */
    private fun stopForMissingPermission(context: Context, dbHelper: DatabaseHelper) {
        dbHelper.saveSetting(SettingsKeys.TRACKING_ENABLED, "false")
        // An instance that never started still shows its tracking notification.
        context.stopService(Intent(context, LocationForegroundService::class.java))
        // A heartbeat of the killed process would wake the service, which clears the notification below.
        StationaryHeartbeatScheduler.cancel(context)
        GeofenceHeartbeatScheduler.cancel(context)
        LocationServiceModule.sendTrackingStoppedEvent(NotificationHelper.StopReason.PERMISSION.name)
        notifyStopped(context, NotificationHelper.StopReason.PERMISSION)
        StatusWorker.enqueue(context)
    }

    /** App permission is not enough: the stop notification has its own channel, blockable alone. */
    private fun canPromptToResume(context: Context): Boolean {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = manager.getNotificationChannel(NotificationHelper.STOPPED_CHANNEL_ID)
        return channel == null || channel.importance != NotificationManager.IMPORTANCE_NONE
    }

    private fun notifyStopped(context: Context, reason: NotificationHelper.StopReason) {
        val notificationManager =
            context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        NotificationHelper(context, notificationManager).let {
            it.createChannel()
            notificationManager.notify(
                NotificationHelper.STOPPED_NOTIFICATION_ID,
                it.buildStoppedNotification(reason, unexpected = true)
            )
        }
    }

    companion object {
        private const val TAG = "TrackingWatchdog"
    }
}
