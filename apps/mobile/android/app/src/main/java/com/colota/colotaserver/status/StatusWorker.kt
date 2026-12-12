/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.status

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.pairedClient
import com.Colota.data.DatabaseHelper
import com.Colota.data.SettingsKeys
import com.Colota.service.ServiceConfig
import com.Colota.sync.http.tls.ClientCertSslContextProvider
import com.Colota.util.AppLogger
import com.Colota.util.SecureStorageHelper
import java.util.concurrent.TimeUnit
import kotlin.coroutines.cancellation.CancellationException

/**
 * Sends the phone's status once after tracking stopped, since no sync pass runs to send it then. It waits for a network
 * the sync condition allows and tries a failed send again, at most [MAX_ATTEMPTS] times.
 */
class StatusWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    companion object {
        private const val TAG = "StatusWorker"
        internal const val UNIQUE_WORK = "colota-status"
        internal const val MAX_ATTEMPTS = 5

        /** Queues the send, unless the sync condition names a Wi-Fi network or a VPN, which WorkManager can't await. */
        fun enqueue(context: Context) {
            val condition = ServiceConfig.fromDatabase(DatabaseHelper.getInstance(context)).syncCondition
            val network = when (condition) {
                "any" -> NetworkType.CONNECTED
                "wifi_any" -> NetworkType.UNMETERED
                else -> {
                    AppLogger.i(TAG, "No status after the stop: sync condition $condition")
                    return
                }
            }
            val request = OneTimeWorkRequestBuilder<StatusWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(network).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.MINUTES)
                .build()
            WorkManager.getInstance(context.applicationContext)
                .enqueueUniqueWork(UNIQUE_WORK, ExistingWorkPolicy.REPLACE, request)
        }
    }

    override suspend fun doWork(): Result {
        val context = applicationContext
        val answer = try {
            val db = DatabaseHelper.getInstance(context)
            // Tracking started again, and the service sends its own status.
            if (db.getSetting(SettingsKeys.TRACKING_ENABLED, "false") == "true") return Result.success()
            if (db.getSetting("isOfflineMode", "false") == "true") return Result.success()
            val client = SecureStorageHelper.getInstance(context).pairedClient { url, token ->
                ColotaApi(url, token) { ClientCertSslContextProvider.getInstance(context).get() }
            } ?: return Result.success()
            val sender = StatusSender.of(context)
            sender.send(client, sender.newestId())
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            AppLogger.e(TAG, "Sending the status failed", e)
            Answer.Retry(0)
        }
        AppLogger.i(TAG, "Status after the stop: ${answer ?: "nothing to send"}")
        if (answer !is Answer.Retry && answer !is Answer.RateLimited) return Result.success()
        if (runAttemptCount + 1 >= MAX_ATTEMPTS) {
            AppLogger.w(TAG, "Status after the stop not sent after $MAX_ATTEMPTS attempts, giving up")
            return Result.failure()
        }
        return Result.retry()
    }
}
