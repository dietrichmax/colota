/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync

import com.Colota.network.NetworkMonitor
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapLatest

/** Tracks a missed, unfinished or failed upload and when a new connection can send it. */
class DueUpload(
    private val network: NetworkMonitor,
    private val clock: () -> Long,
    private val isSyncAllowed: () -> Boolean
) {
    companion object {
        /** Longer than NetworkMonitor's 5 s cache, so the check after it never reads the old connection. */
        internal const val SETTLE_MS = 6_000L
    }

    @Volatile private var missed = false
    @Volatile var hasFailed = false
        private set
    // Compared by identity: a connection that dropped and came back is a new, equal instance
    @Volatile private var triedOn: NetworkMonitor.Connection? = null

    /** For a flush beside the loop. It is not due yet, or a reconnect would queue a second upload behind it. */
    fun flushStarted() {
        triedOn = network.connection.value
    }

    /** Due until [done], so an upload that a settings save cancels is not lost, however long its last request blocks. */
    fun started() {
        missed = true
        hasFailed = false
        triedOn = network.connection.value
    }

    fun done() {
        missed = false
        hasFailed = false
    }

    /** A settings save restarts the loop and may have fixed the failure, so the same connection counts again. */
    fun restarted() {
        hasFailed = false
    }

    fun refused() {
        missed = true
    }

    fun failed() {
        missed = true
        hasFailed = true
    }

    /** True when the last upload failed on another connection than the current one. */
    fun reconnectedSinceFailure(): Boolean = hasFailed && network.connection.value !== triedOn

    suspend fun awaitConnectionChange() {
        network.connection.first { it !== triedOn }
    }

    /**
     * Emits when a settled connection can send an upload that was missed or failed, or whose [waitMs] ran out on the
     * wall clock while the phone slept. The connection an upload failed on doesn't count.
     */
    @OptIn(ExperimentalCoroutinesApi::class)
    fun reconnects(waitMs: Long): Flow<Unit> {
        val waitEnds = clock() + waitMs
        return network.connection
            .filter { !hasFailed || it !== triedOn }
            .mapLatest {
                delay(SETTLE_MS)
                (missed || clock() >= waitEnds) && isSyncAllowed()
            }
            .filter { it }
            .map { }
    }
}
