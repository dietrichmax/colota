/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.sync

import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.TrashList
import com.Colota.colotaserver.pairedClient
import com.Colota.colotaserver.places.AccountPlaces
import com.Colota.colotaserver.status.StatusSender
import com.Colota.colotaserver.takeover.HistoryMismatch
import com.Colota.colotaserver.tripedits.AccountTripEdits
import com.Colota.sync.SyncSchedule
import com.Colota.util.AppLogger
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.coroutines.cancellation.CancellationException

/**
 * Runs [ColotaSync] on a paired phone, beside any endpoint, keeps how each pass ended and holds the next periodic pass
 * after a failed one, then applies the account's trash, sends a change of the [places] list, syncs the [tripEdits] and
 * sends the phone's [status]. [onPass] runs after each pass.
 */
class ColotaUploads(
    private val sync: ColotaSync,
    private val storage: SecureStorageHelper,
    private val api: (baseUrl: String, token: String?) -> ColotaApi,
    private val status: StatusSender,
    private val places: AccountPlaces,
    private val tripEdits: AccountTripEdits,
    private val onPass: () -> Unit = {},
    private val clock: () -> Long = System::currentTimeMillis
) {

    companion object {
        private const val TAG = "ColotaUploads"
        internal const val MAX_RATE_LIMIT_SECONDS = 900L
    }

    @Volatile private var holdUntilMs = 0L
    @Volatile private var failures = 0
    /** True while the hold comes from a pass that failed, not from a rate limit or a refusal. */
    @Volatile private var backingOff = false
    /** True when the next pass after the hold can send the rest. After a refusal only the user asking can. */
    @Volatile var willRetry = false
        private set

    /** The trash as last read, which a 304 stands for. */
    @Volatile private var trash: TrashList? = null

    fun holdMs(): Long = (holdUntilMs - clock()).coerceIn(0, MAX_RATE_LIMIT_SECONDS * 1000)

    fun paired(): Boolean = runCatching { storage.getString(KEY_COLOTA_DEVICE_TOKEN) != null }.getOrDefault(false)

    /** Tells the server that tracking started, since the first pass waits a sync interval. Never throws. */
    suspend fun started() {
        try {
            val client = storage.pairedClient(api) ?: return
            status.send(client, withContext(Dispatchers.IO) { status.newestId() })
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            AppLogger.e(TAG, "Sending the status failed", e)
        }
    }

    /**
     * One pass. [userAsked] ignores the hold and lets the days the server refused send again; [reconnected] ignores
     * only the hold after a failed pass and starts the backoff again. Never throws.
     */
    suspend fun run(userAsked: Boolean, reconnected: Boolean = false) {
        if (!userAsked && clock() < holdUntilMs && !(reconnected && backingOff)) return
        backingOff = false
        willRetry = false
        if (reconnected) failures = 0
        var historyMismatch = false
        val answer = try {
            val client = storage.pairedClient(api) ?: return
            val upTo = withContext(Dispatchers.IO) { status.newestId() }
            if (userAsked) sync.release()
            val synced = try {
                sync.sync(client)
            } catch (e: HistoryMismatch) {
                AppLogger.e(TAG, "The account's history doesn't check out", e)
                historyMismatch = true
                Answer.Retry(0)
            }
            synced.also {
                applyTrash(client)
                if (it !is Answer.RateLimited) {
                    places.push(client)
                    tripEdits.sync(client)
                    status.send(client, upTo)
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            AppLogger.e(TAG, "Sync failed", e)
            Answer.Retry(0)
        }
        if (answer is Answer.Ok) failures = 0 else AppLogger.w(TAG, "Sync stopped: $answer")
        try {
            sync.recordOutcome(answer, historyMismatch)
        } catch (e: Exception) {
            AppLogger.e(TAG, "Recording how the sync stopped failed", e)
        }
        onPass()
        backingOff = answer is Answer.Retry
        val now = clock()
        holdUntilMs = when (answer) {
            is Answer.Ok -> 0L
            is Answer.RateLimited ->
                now + (answer.retryAfterSeconds ?: MAX_RATE_LIMIT_SECONDS).coerceIn(1, MAX_RATE_LIMIT_SECONDS) * 1000
            is Answer.Retry -> now + SyncSchedule.backoffSeconds(++failures) * 1000
            // The same request gets the same answer, so only the user asking sends it again.
            is Answer.Refused -> Long.MAX_VALUE
        }
        willRetry = backingOff || answer is Answer.RateLimited
    }

    /**
     * After sealing, so points sealed in this pass can be hidden, then deletes what is due for good; a failure here
     * leaves the pass's answer alone.
     */
    private suspend fun applyTrash(client: ColotaApi) {
        try {
            val held = trash
            when (val answer = client.trash(held?.tag)) {
                is Answer.Ok -> {
                    val list = answer.value ?: held ?: return
                    trash = list
                    val moved = sync.applyTrash(list.entries)
                    if (moved > 0) AppLogger.i(TAG, "Trash: $moved points moved")
                    val purged = sync.purge(client, list.entries)
                    if (purged !is Answer.Ok) AppLogger.w(TAG, "Deleting the trash for good stopped: $purged")
                }
                else -> AppLogger.w(TAG, "Reading the trash stopped: $answer")
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            AppLogger.e(TAG, "Applying the trash failed", e)
        }
    }
}
