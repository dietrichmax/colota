/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.live

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.Colota.service.LocationForegroundService
import com.Colota.util.AppLogger
import java.util.concurrent.TimeUnit
import kotlin.coroutines.cancellation.CancellationException

/**
 * Ends the live links marked for it on the server, also while tracking is stopped. It tries again until the server
 * answers or a link's time is up.
 */
class LiveEndWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    companion object {
        private const val TAG = "LiveEndWorker"
        internal const val UNIQUE_WORK = "colota-live-end"

        /** Ignores the sync condition and offline mode, since an end carries no location. */
        fun enqueue(context: Context) {
            val request = OneTimeWorkRequestBuilder<LiveEndWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.LINEAR, 5, TimeUnit.MINUTES)
                .build()
            // Replaced, since a run under way may have read the links before this one was marked.
            WorkManager.getInstance(context.applicationContext)
                .enqueueUniqueWork(UNIQUE_WORK, ExistingWorkPolicy.REPLACE, request)
        }
    }

    override suspend fun doWork(): Result {
        val context = applicationContext
        return try {
            val live = LiveSharing.of(context) { LocationForegroundService.refreshNotification(context) }
            if (live.finishEnding()) Result.success() else Result.retry()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            AppLogger.e(TAG, "Ending the live links failed", e)
            Result.retry()
        }
    }
}
