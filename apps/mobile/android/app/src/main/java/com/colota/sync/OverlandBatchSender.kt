/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync

import com.Colota.data.DatabaseHelper
import com.Colota.data.QueuedLocation
import com.Colota.sync.http.BatchResult
import com.Colota.sync.http.NetworkManager
import com.Colota.util.AppLogger
import kotlinx.coroutines.yield
import org.json.JSONObject

/** Posts queue rows as one Overland batch and bisects a rejected batch down to the rows the server refuses. */
class OverlandBatchSender(
    private val dbHelper: DatabaseHelper,
    private val networkManager: NetworkManager,
    private val onRateLimited: (retryAfterSeconds: Long?) -> Unit
) {
    companion object {
        private const val TAG = "SyncManager"
    }

    /**
     * True when the pass has to stop. [onProgress] hears each finished piece of the bisect: the rows it sent and the rows
     * it failed.
     */
    suspend fun sendBatchRecursive(
        items: List<QueuedLocation>,
        endpoint: String,
        authHeaders: Map<String, String>,
        onProgress: (sent: Int, failed: Int) -> Unit = { _, _ -> },
    ): Boolean {
        if (items.isEmpty()) return false

        // One corrupt payload must not fail the whole batch
        val parsed = items.mapNotNull { item ->
            try {
                item to JSONObject(item.payload)
            } catch (e: Exception) {
                AppLogger.e(TAG, "Corrupt queue row ${item.queueId}, bumping retry counter", e)
                dbHelper.incrementRetryCount(item.queueId, "Corrupt payload")
                null
            }
        }
        val corruptedFailed = items.size - parsed.size
        if (corruptedFailed > 0) onProgress(0, corruptedFailed)
        if (parsed.isEmpty()) return false

        val parseableItems = parsed.map { it.first }
        val payloads = parsed.map { it.second }
        val customFields = PayloadBuilder.extractEnvelopeCustomFields(payloads.first())

        val result = networkManager.sendBatchToEndpoint(
            items = payloads,
            customFields = customFields,
            endpoint = endpoint,
            extraHeaders = authHeaders,
        )

        return when (result) {
            BatchResult.Success -> {
                dbHelper.markLocationsSent(parseableItems.map { it.locationId })
                dbHelper.removeBatchFromQueue(parseableItems.map { it.queueId })
                onProgress(parseableItems.size, 0)
                false
            }
            is BatchResult.ClientError -> {
                if (parseableItems.size == 1) {
                    dbHelper.incrementRetryCount(parseableItems[0].queueId, "4xx: ${result.code}")
                    onProgress(0, 1)
                    false
                } else {
                    val mid = parseableItems.size / 2
                    if (sendBatchRecursive(parseableItems.take(mid), endpoint, authHeaders, onProgress)) return true
                    yield()
                    sendBatchRecursive(parseableItems.drop(mid), endpoint, authHeaders, onProgress)
                }
            }
            is BatchResult.ServerError -> {
                retryReason(result)?.let { reason ->
                    parseableItems.forEach { dbHelper.incrementRetryCount(it.queueId, reason) }
                }
                onProgress(0, parseableItems.size)
                true
            }
            is BatchResult.RateLimited -> {
                onRateLimited(result.retryAfterSeconds)
                onProgress(0, parseableItems.size)
                true
            }
            BatchResult.NetworkError -> {
                onProgress(0, parseableItems.size)
                true
            }
        }
    }
}
