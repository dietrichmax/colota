/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import com.Colota.sync.SyncSchedule
import com.Colota.util.AppLogger
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import kotlin.coroutines.cancellation.CancellationException

/** Runs [ColotaSync] on a paired phone, beside any endpoint, and holds the next periodic pass after a failed one. */
class ColotaUploads(
    private val sync: ColotaSync,
    private val storage: SecureStorageHelper,
    private val api: (baseUrl: String, token: String?) -> ColotaApi,
    private val clock: () -> Long = System::currentTimeMillis
) {

    companion object {
        private const val TAG = "ColotaUploads"
        internal const val MAX_RATE_LIMIT_SECONDS = 900L
    }

    @Volatile private var holdUntilMs = 0L
    @Volatile private var failures = 0

    fun paired(): Boolean = runCatching { storage.getString(KEY_COLOTA_DEVICE_TOKEN) != null }.getOrDefault(false)

    /** One pass. [userAsked] ignores the hold and lets the days the server refused send again. Never throws. */
    suspend fun run(userAsked: Boolean) {
        if (!userAsked && clock() < holdUntilMs) return
        val answer = try {
            val url = storage.getString(KEY_COLOTA_SERVER_URL) ?: return
            val token = storage.getString(KEY_COLOTA_DEVICE_TOKEN) ?: return
            if (userAsked) sync.release()
            sync.sync(api(url, token))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            AppLogger.e(TAG, "Sync failed", e)
            Answer.Retry(0)
        }
        if (answer is Answer.Ok) failures = 0 else AppLogger.w(TAG, "Sync stopped: $answer")
        val now = clock()
        holdUntilMs = when (answer) {
            is Answer.Ok -> 0L
            is Answer.RateLimited ->
                now + (answer.retryAfterSeconds ?: MAX_RATE_LIMIT_SECONDS).coerceIn(0, MAX_RATE_LIMIT_SECONDS) * 1000
            is Answer.Retry -> now + SyncSchedule.backoffSeconds(++failures) * 1000
            // The same request gets the same answer, so only the user asking sends it again.
            is Answer.Refused -> Long.MAX_VALUE
        }
    }
}
