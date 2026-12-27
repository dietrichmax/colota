/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync

import com.Colota.util.AppLogger
import com.Colota.bridge.LocationServiceModule
import com.Colota.data.DatabaseHelper
import com.Colota.util.TimedCache
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import com.Colota.sync.http.NetworkManager
import com.Colota.sync.http.BatchResult
import com.Colota.network.NetworkMonitor
import com.Colota.network.SyncConditions
import com.Colota.colotaserver.sync.ColotaUploads
import com.Colota.colotaserver.live.LiveSharing

/**
 * Two sync modes: instant (syncInterval=0) sends each location on arrival,
 * periodic (syncInterval>0) batches uploads at the configured interval.
 */
class SyncManager(
    private val dbHelper: DatabaseHelper,
    private val networkManager: NetworkManager,
    private val networkMonitor: NetworkMonitor,
    private val scope: CoroutineScope,
    private val colota: ColotaUploads? = null,
    private val clock: () -> Long = System::currentTimeMillis,
    private val live: LiveSharing? = null
) {
    companion object {
        private const val TAG = "SyncManager"
        /** For points recorded during a pass; without a limit a slow server would keep it running for the whole drive. */
        private const val EXTRA_BATCHES_PER_SYNC = 10
        // Instant sync ticks every 30 s; the server takes 180 uploads per device in 15 minutes.
        internal const val COLOTA_MIN_INTERVAL_SECONDS = 60L
        internal const val LIVE_INTERVAL_SECONDS = 60L
    }

    private val batchSender = OverlandBatchSender(dbHelper, networkManager, ::noteRateLimit)
    private val pointSender = PointSender(dbHelper, networkManager, ::noteRateLimit)
    private val transitionSender = TransitionSender(dbHelper, networkManager, ::noteRateLimit)
    private val schedule = SyncSchedule(clock)

    /** Swapped as a whole, so no upload pairs a new endpoint with the credentials of the old one. */
    private class Config(
        val endpoint: String = "",
        val syncIntervalSeconds: Int = 0,
        val retryIntervalSeconds: Int = 300,
        val isOfflineMode: Boolean = false,
        val syncCondition: String = "any",
        val syncSsid: String = "",
        val authHeaders: Map<String, String> = emptyMap(),
        val httpMethod: String = "POST",
        val apiFormat: ApiFormat = ApiFormat.FIELD_MAPPED,
        val overlandBatchSize: Int = 50,
        val sendsTransitions: Boolean = false,
    )

    @Volatile private var config = Config()

    // Kept across a restart: every settings save restarts the loops
    private val due = DueUpload(networkMonitor, clock, ::isSyncAllowed)
    private val colotaDue = DueUpload(networkMonitor, clock, ::isSyncAllowed)

    private var syncJob: Job? = null
    private var colotaJob: Job? = null
    private var liveJob: Job? = null
    @Volatile var lastSuccessfulSyncTime: Long = 0
        private set

    private fun markSuccess() {
        val now = System.currentTimeMillis()
        lastSuccessfulSyncTime = now
        SyncState.recordSuccess(now)
    }
    @Volatile private var consecutiveFailures = 0

    private val queueCountCache = TimedCache(5000L) { dbHelper.getQueuedCount() }

    /** One pass at a time: two passes fetch the same oldest rows and post each of them twice. */
    private val syncMutex = Mutex()

    /** Set while a manual flush waits on [syncMutex]; the running pass reports to its screen, which gives up on silence. */
    @Volatile private var waitingFlushTotal: Int? = null

    /** Queue rows an instant send is posting or about to post; a pass skips them instead of posting them a second time. */
    private val instantInFlight: MutableSet<Long> = ConcurrentHashMap.newKeySet()

    /** Above 0 while stored geofence events wait for their points to be sent; a pass then sends no events. */
    private val eventsHeld = AtomicInteger()

    /** A new interval or a flush that was cut off. */
    private val waitChanged = Channel<Unit>(Channel.CONFLATED)

    /** A Sync now to Colota Server that was cut off. */
    private val colotaCutOff = Channel<Unit>(Channel.CONFLATED)

    fun updateConfig(
        endpoint: String,
        syncIntervalSeconds: Int,
        retryIntervalSeconds: Int,
        isOfflineMode: Boolean,
        syncCondition: String,
        syncSsid: String,
        authHeaders: Map<String, String>,
        httpMethod: String = "POST",
        apiFormat: ApiFormat = ApiFormat.FIELD_MAPPED,
        overlandBatchSize: Int = 50,
        sendsTransitions: Boolean = false,
    ) {
        val intervalDiffers = syncIntervalSeconds != config.syncIntervalSeconds
        config = Config(
            endpoint = endpoint,
            syncIntervalSeconds = syncIntervalSeconds,
            retryIntervalSeconds = retryIntervalSeconds.coerceAtLeast(1),
            isOfflineMode = isOfflineMode,
            syncCondition = syncCondition,
            syncSsid = syncSsid,
            authHeaders = authHeaders,
            httpMethod = httpMethod,
            apiFormat = apiFormat,
            overlandBatchSize = overlandBatchSize.coerceIn(1, 500),
            sendsTransitions = sendsTransitions,
        )
        if (intervalDiffers) waitChanged.trySend(Unit)
    }

    fun startPeriodicSync() {
        consecutiveFailures = 0
        due.restarted()
        colotaDue.restarted()
        AppLogger.d(TAG, "Starting periodic sync: interval=${config.syncIntervalSeconds}s, endpoint=${if (config.endpoint.isBlank()) "NONE" else AppLogger.maskSensitiveUrlValues(config.endpoint)}")
        syncJob = scope.launch {
            var resumingWait = false
            var backoffStep = 0
            var backoffServed = false
            while (isActive) {
                val waitMs = calculateNextSyncDelay(resumingWait) * 1000L
                val early = if (backoffServed) true else withTimeoutOrNull(waitMs) {
                    merge(waitChanged.receiveAsFlow().map { false }, due.reconnects(waitMs).map { true }).first()
                }
                backoffServed = false
                resumingWait = early == false
                if (resumingWait && due.hasFailed && config.syncIntervalSeconds > 0) {
                    val untilTick = calculateNextSyncDelay(resumingWait = true)
                    backoffServed = waitForRetry(minOf(SyncSchedule.backoffSeconds(++backoffStep), untilTick))
                }
                if (resumingWait) continue
                if (early == true) schedule.restart()

                val queued = getCachedQueuedCount()
                val allowed = isSyncAllowed()
                // Instant mode idles every 30 s; only a periodic tick or a stuck queue is worth a line
                if (config.syncIntervalSeconds > 0 || queued > 0) {
                    AppLogger.d(TAG, "Sync tick: queue=$queued allowed=$allowed" + if (config.endpoint.isBlank()) " endpoint=NONE" else "")
                }
                if (!allowed) {
                    due.refused()
                    continue
                }
                if (due.reconnectedSinceFailure()) backoffStep = 0
                due.started()
                val rateLimitWait = rateLimitWaitSeconds()
                if (rateLimitWait > 0) {
                    AppLogger.d(TAG, "Sync skipped: rate limited for ${rateLimitWait}s")
                    due.failed()
                    backoffServed = waitForRetry(rateLimitWait)
                    continue
                }

                if (config.endpoint.isNotBlank() && (queued > 0 || dbHelper.getQueuedTransitionCount() > 0)) {
                    if (syncMutex.isLocked) AppLogger.d(TAG, "Sync tick waiting for the running sync")
                    val errorMessage: String? = syncMutex.withLock {
                        try {
                            val success = performSyncAndCheckSuccess()

                            if (success) {
                                if (consecutiveFailures > 0) {
                                    AppLogger.i(TAG, "Sync restored")
                                }
                                consecutiveFailures = 0
                                // A rate limit names its own wait, so only other cut-offs climb
                                if (!due.hasFailed || rateLimitWaitSeconds() > 0) backoffStep = 0
                                null
                            } else {
                                "Sync failed"
                            }
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: Exception) {
                            AppLogger.e(TAG, "Sync error", e)
                            e.message ?: "Sync error"
                        }
                    }

                    if (errorMessage != null) {
                        consecutiveFailures++
                        if (consecutiveFailures >= 3) {
                            SyncState.recordError(AppLogger.maskSensitiveUrlValues(errorMessage))
                            LocationServiceModule.sendSyncErrorEvent(
                                "$errorMessage ($consecutiveFailures consecutive failures)",
                                getCachedQueuedCount()
                            )
                        }
                        due.failed()
                    }
                    // A pass cut off after some rows is retried like a failed one, but never later than the interval.
                    // Instant mode retries it on its own interval.
                    if (errorMessage != null || (due.hasFailed && config.syncIntervalSeconds > 0)) {
                        val step = SyncSchedule.backoffSeconds(++backoffStep)
                        val backoffSeconds = if (errorMessage != null) step else minOf(step, config.syncIntervalSeconds.toLong())
                        AppLogger.w(TAG, "Backoff: ${backoffSeconds}s")
                        // Instant mode adds its retry interval to the backoff
                        backoffServed = waitForRetry(backoffSeconds) && config.syncIntervalSeconds > 0
                    }
                } else {
                    backoffStep = 0
                    due.done()
                }
            }
        }
        val paired = colota?.paired() == true
        // Its own loop on the same interval, so neither an endpoint backoff nor a long upload holds the other.
        colotaJob = colota?.takeIf { paired }?.let { uploads ->
            scope.launch {
                if (isSyncAllowed()) uploads.started()
                var retryInMs: Long? = null
                while (isActive) {
                    val waitMs = retryInMs ?: (maxOf(config.syncIntervalSeconds.toLong(), COLOTA_MIN_INTERVAL_SECONDS) * 1000L)
                    retryInMs = null
                    val cutOff = withTimeoutOrNull(waitMs) {
                        merge(colotaCutOff.receiveAsFlow().map { true }, colotaDue.reconnects(waitMs).map { false }).first()
                    }
                    if (cutOff == true) {
                        if (uploads.willRetry) retryInMs = uploads.holdMs()
                        continue
                    }
                    if (!isSyncAllowed()) {
                        colotaDue.refused()
                        continue
                    }
                    val reconnected = colotaDue.reconnectedSinceFailure()
                    colotaDue.started()
                    uploads.run(userAsked = false, reconnected = reconnected)
                    if (uploads.willRetry) {
                        colotaDue.failed()
                        retryInMs = uploads.holdMs()
                    } else {
                        colotaDue.done()
                    }
                }
            }
        }
        // A live link sends over any connection, whatever the sync condition says.
        liveJob = live?.takeIf { paired }?.let { sharing ->
            scope.launch {
                while (isActive) {
                    delay(LIVE_INTERVAL_SECONDS * 1000L)
                    sharing.run(online = !config.isOfflineMode && networkMonitor.isNetworkAvailable())
                }
            }
        }
    }

    fun stopPeriodicSync() {
        syncJob?.cancel()
        syncJob = null
        colotaJob?.cancel()
        colotaJob = null
        liveJob?.cancel()
        liveJob = null
        AppLogger.d(TAG, "Periodic sync stopped")
    }

    /** [userAsked] sends whatever the sync condition says; an automatic flush stops once it is no longer met. */
    suspend fun manualFlush(userAsked: Boolean = true) {
        if (config.endpoint.isBlank()) return
        if (syncMutex.isLocked) AppLogger.d(TAG, "Manual flush waiting for the running sync")
        waitingFlushTotal = dbHelper.getQueuedCount()
        var total = 0
        var pass = SyncPass(0, 0)
        try {
            syncMutex.withLock {
                waitingFlushTotal = null
                total = dbHelper.getQueuedCount()
                due.flushStarted()
                val sentTo = config.endpoint
                val rateLimitWait = rateLimitWaitSeconds()
                if (rateLimitWait > 0) {
                    AppLogger.d(TAG, "Manual flush skipped: rate limited for ${rateLimitWait}s")
                } else {
                    AppLogger.d(TAG, "Manual flush started: $total items in queue")
                    pass = syncQueue(userAsked) { sent, failed -> LocationServiceModule.sendSyncProgressEvent(sent, failed, total) }
                }
                if (!pass.stopped && rateLimitWait <= 0) {
                    due.done()
                } else {
                    // A new server hasn't failed yet
                    if (config.endpoint != sentTo) due.refused() else due.failed()
                    // In instant mode it would start the retry interval over
                    if (config.syncIntervalSeconds > 0) waitChanged.trySend(Unit)
                }
            }
        } finally {
            waitingFlushTotal = null
            // Only this event ends the pass for the screen, so it goes out even after a throw or a cancel while waiting
            invalidateQueueCache()
            val remaining = runCatching { dbHelper.getQueuedCount() }.getOrDefault(total - pass.sent)
            LocationServiceModule.sendSyncProgressEvent(
                pass.sent, pass.failed, pass.sent + pass.failed, remaining, rateLimitWaitSeconds().takeIf { it > 0 }
            )
        }
    }

    suspend fun syncColotaNow() {
        val uploads = colota?.takeIf { !config.isOfflineMode } ?: return
        colotaDue.flushStarted()
        uploads.run(userAsked = true)
        if (uploads.willRetry) {
            colotaDue.failed()
            colotaCutOff.trySend(Unit)
        } else {
            colotaDue.done()
        }
    }

    suspend fun queueAndSend(locationId: Long, payload: JSONObject, bypassInterval: Boolean = false) =
        queueAndSendAll(listOf(locationId to payload), bypassInterval)

    /** Queues all [points] (location id to payload) before the first send, which can wait out a network timeout. */
    suspend fun queueAndSendAll(points: List<Pair<Long, JSONObject>>, bypassInterval: Boolean = false) {
        if (config.isOfflineMode) {
            AppLogger.d(TAG, "Skipping queue for ${points.size} location(s) - offline mode")
            return
        }

        val queueIds = mutableListOf<Long>()
        try {
            points.forEach { (locationId, payload) ->
                val queueId = dbHelper.addToQueue(locationId, payload.toString())
                queueIds.add(queueId)
                // Registered at once: a later pass skips this row, a running one may already hold it
                instantInFlight.add(queueId)
            }
            invalidateQueueCache()

            val current = config
            if (current.endpoint.isBlank()) {
                AppLogger.d(TAG, "Queued ${points.size} location(s) - no endpoint configured")
                return
            }
            if (current.syncIntervalSeconds != 0 && !bypassInterval) return
            if (syncMutex.isLocked) {
                AppLogger.d(TAG, "Instant send deferred: a sync is running")
                return
            }
            points.forEachIndexed { i, (locationId, payload) -> sendInstantly(queueIds[i], locationId, payload) }
        } finally {
            instantInFlight.removeAll(queueIds)
        }
    }

    private suspend fun sendInstantly(queueId: Long, locationId: Long, payload: JSONObject) {
        val current = config
        if (!isSyncAllowed(current)) return
        if (rateLimitWaitSeconds() > 0) {
            AppLogger.d(TAG, "Instant send deferred: rate limited")
            return
        }
        AppLogger.d(TAG, "Instant send")
        val result = networkManager.sendToEndpoint(
            payload, current.endpoint, current.authHeaders, current.httpMethod, current.apiFormat
        )

        if (result == BatchResult.Success) {
            dbHelper.markLocationsSent(listOf(locationId))
            dbHelper.removeFromQueueByLocationId(locationId)
            invalidateQueueCache()
            markSuccess()
        } else {
            if (result is BatchResult.RateLimited) noteRateLimit(result.retryAfterSeconds)
            retryReason(result)?.let { dbHelper.incrementRetryCount(queueId, it) }
        }
    }

    /** Stores the events before [savePoints], which can wait out network timeouts, and sends them after it. */
    suspend fun queueTransitions(payloads: List<JSONObject>, savePoints: suspend () -> Unit) {
        if (config.isOfflineMode) return savePoints()
        eventsHeld.incrementAndGet()
        try {
            payloads.forEach { dbHelper.addTransition(it.toString()) }
            savePoints()
        } finally {
            eventsHeld.decrementAndGet()
        }
        if (config.endpoint.isNotBlank() && isSyncAllowed()) manualFlush(userAsked = false)
    }

    fun isSyncAllowed(): Boolean = isSyncAllowed(config)

    private fun isSyncAllowed(current: Config): Boolean {
        if (current.isOfflineMode || !networkMonitor.isNetworkAvailable()) return false
        val allowed = SyncConditions.met(current.syncCondition, networkMonitor) { networkMonitor.isConnectedToSsid(current.syncSsid) }
        if (!allowed && current.syncCondition != "any") {
            AppLogger.d(TAG, "Sync skipped: condition=${current.syncCondition} not met")
        }
        return allowed
    }

    fun getCachedQueuedCount(): Int = queueCountCache.get()

    fun invalidateQueueCache() = queueCountCache.invalidate()

    private fun pendingCount(): Int = dbHelper.getQueuedCount() + dbHelper.getQueuedTransitionCount()

    private suspend fun performSyncAndCheckSuccess(): Boolean {
        val countBefore = pendingCount()
        val pass = syncQueue(userAsked = false)
        val countAfter = pendingCount()
        // Cut off after some rows it counts as a success, but the rest is still due
        if (pass.stopped) due.failed() else due.done()

        invalidateQueueCache()

        // A pass that only skipped rows an instant send was still posting did not fail
        val success = countAfter < countBefore || countAfter == 0 || (pass.sent + pass.failed == 0 && pass.skippedInFlight > 0)
        if (success && countAfter == 0) {
            markSuccess()
        }

        return success
    }

    fun rateLimitWaitSeconds(): Long = SyncState.rateLimitWaitSeconds(clock())

    private fun noteRateLimit(retryAfterSeconds: Long?) {
        val wait = SyncState.holdFor(retryAfterSeconds, clock())
        AppLogger.w(TAG, "Rate limited: holding uploads for ${wait}s")
    }

    /** False when a changed connection ended it early. */
    private suspend fun waitForRetry(seconds: Long): Boolean =
        withTimeoutOrNull(seconds * 1000L) { due.awaitConnectionChange() } == null

    /** What one pass moved. Rows that failed or were recorded during it may still be queued. */
    data class SyncPass(val sent: Int, val failed: Int, val skippedInFlight: Int = 0, val stopped: Boolean = false)

    private suspend fun syncQueue(
        userAsked: Boolean,
        onProgress: ((sent: Int, failed: Int) -> Unit)? = null
    ): SyncPass = coroutineScope {
        // One server for the entire pass; maySend and sendsTransitions read the live settings
        val current = config
        val fetchSize = if (current.apiFormat == ApiFormat.OVERLAND_BATCH) current.overlandBatchSize else 50
        val maxBatches = dbHelper.getQueuedCount() / fetchSize + EXTRA_BATCHES_PER_SYNC
        var totalProcessed = 0
        var totalSucceeded = 0
        var totalFailed = 0
        var skippedInFlight = 0
        var batchNumber = 1
        // A failed row stays queued, so a later fetch would post it again
        val attempted = mutableSetOf<Long>()
        var passStopped = false

        // Every chunk reports, sent or not: silence reads as a dead service and frees Sync Now mid-pass
        fun reportProgress() {
            if (onProgress != null) onProgress(totalSucceeded, totalFailed)
            else waitingFlushTotal?.let { LocationServiceModule.sendSyncProgressEvent(totalSucceeded, totalFailed, it) }
        }

        // A long pass can outlive its Wi-Fi or its server. "Sync first" turns offline mode on while its flush still runs.
        fun maySend() = config.endpoint == current.endpoint && (userAsked || isSyncAllowed())

        while (isActive && batchNumber <= maxBatches) {
            if (!maySend()) {
                AppLogger.d(TAG, "Sync pass stopped: the connection or the settings changed")
                passStopped = true
                break
            }
            // The failed rows may come first, so without the extra they would fill the fetch and end the pass
            val fetched = dbHelper.getQueuedLocations(fetchSize + totalFailed)
            val queued = fetched.filterNot { it.queueId in instantInFlight || it.queueId in attempted }.take(fetchSize)
            attempted += queued.map { it.queueId }
            skippedInFlight += fetched.count { it.queueId in instantInFlight }
            if (queued.isEmpty()) {
                if (totalProcessed > 0) {
                    val kept = if (totalFailed == 0) "" else ", $totalFailed kept for the next sync"
                    AppLogger.d(TAG, "Sync complete: $totalProcessed items in ${batchNumber - 1} batches$kept")
                }
                break
            }

            AppLogger.d(TAG, "Processing batch $batchNumber/$maxBatches: ${queued.size} items")

            val processedBefore = totalProcessed

            if (current.apiFormat == ApiFormat.OVERLAND_BATCH) {
                val stop = batchSender.sendBatchRecursive(queued, current.endpoint, current.authHeaders) { sent, failed ->
                    totalProcessed += sent
                    totalSucceeded += sent
                    totalFailed += failed
                    reportProgress()
                }
                if (stop) {
                    AppLogger.d(TAG, "Sync pass stopped: the server is unreachable, failing or rate limiting")
                    passStopped = true
                    break
                }
            } else {
                var stopped: String? = null
                for (chunk in queued.chunked(10)) {
                    val result = pointSender.sendChunk(
                        chunk, current.endpoint, current.authHeaders, current.httpMethod, current.apiFormat
                    )
                    totalProcessed += result.sent
                    totalSucceeded += result.sent
                    totalFailed += result.failed
                    reportProgress()

                    stopped = result.stopReason
                    if (stopped != null) break
                    yield()
                }
                if (stopped != null) {
                    AppLogger.d(TAG, "Sync pass stopped: $stopped")
                    passStopped = true
                    break
                }
            }

            if (totalProcessed == processedBefore) {
                AppLogger.d(TAG, "No progress in batch $batchNumber, stopping sync pass")
                // The least tried rows come first, so behind a full batch of new ones more may follow
                if (queued.size == fetchSize && queued.last().retryCount == 0) passStopped = true
                break
            }

            batchNumber++
        }

        if (batchNumber > maxBatches) {
            AppLogger.w(TAG, "Sync paused: reached batch limit. Remaining items will sync next cycle.")
        }

        var eventsSent = 0
        if (!config.sendsTransitions) {
            // Unsendable events would count as pending forever and fail every pass
            val dropped = dbHelper.clearTransitions()
            if (dropped > 0) AppLogger.d(TAG, "Dropped $dropped geofence events that are no longer sent")
        } else if (!passStopped && batchNumber <= maxBatches && eventsHeld.get() == 0 && isActive) {
            // A capped pass leaves points queued, and an event must not overtake its point
            val events = if (current.apiFormat == ApiFormat.OVERLAND_BATCH) {
                transitionSender.sendAlone(current.endpoint, current.authHeaders)
            } else {
                transitionSender.sendEach(current.endpoint, current.authHeaders, current.httpMethod)
            }
            eventsSent = events.sent
            passStopped = events.stopped
        }

        invalidateQueueCache()

        if (totalSucceeded > 0 || eventsSent > 0) {
            markSuccess()
        }

        SyncPass(totalSucceeded, totalFailed, skippedInFlight, passStopped)
    }

    private fun calculateNextSyncDelay(resumingWait: Boolean): Long {
        if (config.syncIntervalSeconds <= 0) {
            return if (getCachedQueuedCount() > 0 || dbHelper.getQueuedTransitionCount() > 0) {
                config.retryIntervalSeconds.toLong()
            } else {
                30L
            }
        }

        return schedule.nextPeriodicDelaySeconds(config.syncIntervalSeconds, resumingWait)
    }
}
