/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.live

import android.content.Context
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.UploadResult
import com.Colota.colotaserver.blocks.PointRows
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.pairedClient
import com.Colota.data.DatabaseHelper
import com.Colota.sync.http.tls.ClientCertSslContextProvider
import com.Colota.util.AppLogger
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.cancellation.CancellationException

/** A link to share: [url] carries the key, so it is shown to the user and never logged. */
class SharedLink(val id: String, val url: String, val createdAt: Long, val endsAt: Long)

/**
 * Creates, feeds and ends this phone's live links (FORMATS.md, Live Link). The service runs [run] about once a minute
 * while tracking; the bridge creates and ends links and the notification's action ends them all. [onChange] runs when
 * the running links changed, so the notification follows. [endLater] queues [finishEnding] ([LiveEndWorker]).
 */
class LiveSharing(
    private val links: LiveLinks,
    private val db: DatabaseHelper,
    private val storage: SecureStorageHelper,
    private val api: (baseUrl: String, token: String?) -> ColotaApi,
    private val onChange: () -> Unit = {},
    private val endLater: () -> Unit = {},
    private val clock: () -> Long = System::currentTimeMillis
) {

    companion object {
        private const val TAG = "LiveSharing"
        private val STORED = setOf(UploadResult.STORED, UploadResult.ALREADY_STORED)
        // 404: the link ended. 401: the phone was removed, which ends its links.
        private val GONE = setOf(401, 404)

        fun of(context: Context, onChange: () -> Unit): LiveSharing {
            val storage = SecureStorageHelper.getInstance(context)
            return LiveSharing(LiveLinks(storage), DatabaseHelper.getInstance(context), storage, { url, token ->
                ColotaApi(url, token) { ClientCertSslContextProvider.getInstance(context).get() }
            }, onChange, { LiveEndWorker.enqueue(context) })
        }

        internal fun url(server: String, id: String, key: ByteArray) =
            "${server.trimEnd('/')}/#live=$id.${Base64.getUrlEncoder().withoutPadding().encodeToString(key)}"
    }

    // Sealed bytes wait here until the server answers for them, so a lost answer never stores a point twice.
    private val unanswered = ConcurrentHashMap<String, LiveBlocks.Batch>()

    private fun now() = clock() / 1000

    /** The end of the last running link in Unix seconds, null without one. */
    fun runningUntil(): Long? = links.running(now()).maxOfOrNull { it.endsAt }

    /** The running links with the address each one is shared under, none on an unpaired phone. */
    fun running(): List<SharedLink> {
        val server = storage.getString(KEY_COLOTA_SERVER_URL) ?: return emptyList()
        return links.running(now()).map { SharedLink(it.id, url(server, it.id, it.key), it.createdAt, it.endsAt) }
    }

    /**
     * A link for [hours] that shares the points recorded from now on. Throws on an unpaired phone, also one unpaired
     * while the server answered; any other failure is the server's answer.
     */
    suspend fun create(hours: Int): Answer<SharedLink> {
        val client = storage.pairedClient(api) ?: throw IllegalStateException("Not paired")
        val server = storage.getString(KEY_COLOTA_SERVER_URL) ?: throw IllegalStateException("Not paired")
        // Read before asking, so a point recorded while the server answers is the link's.
        val after = PointRows.newestId(db.readableDatabase)
        val createdAt = now()
        val key = ColotaObjects.randomBytes(ColotaObjects.KEY_BYTES)
        return when (val answer = client.createLiveLink(hours)) {
            is Answer.Ok -> {
                val id = answer.value
                // By this phone's clock, so the server's time can't keep a link running longer than the user chose.
                val endsAt = createdAt + hours * 3600L
                // Unpairing wipes the links under the same lock, so no key outlives it.
                synchronized(LiveLinks.lock) {
                    check(storage.getString(KEY_COLOTA_SERVER_URL) == server) { "Not paired" }
                    links.add(LiveLink(id, key, createdAt, endsAt, after))
                }
                onChange()
                Answer.Ok(SharedLink(id, url(server, id, key), createdAt, endsAt))
            }
            is Answer.Refused -> answer
            is Answer.RateLimited -> answer
            is Answer.Retry -> answer
        }
    }

    /** Stops sending to [id] at once; [LiveEndWorker] ends it on the server. */
    fun end(id: String) = ending { links.markEnding(id) }

    fun endAll() = ending { links.markEnding() }

    private fun ending(mark: () -> Unit) {
        mark()
        onChange()
        endLater()
    }

    /**
     * Ends the marked links on the server, false while one still runs there. A link whose time is up is forgotten, so
     * an unreachable server doesn't keep this going.
     */
    suspend fun finishEnding(): Boolean {
        if (links.dropEnded(now())) onChange()
        val client = storage.pairedClient(api) ?: return true
        links.all().filter { it.ending }.forEach { finish(client, it) }
        return links.all().none { it.ending }
    }

    /**
     * One pass: forgets the links whose time is up and, when [online], sends each running link what was recorded since
     * its last block. Never throws.
     */
    suspend fun run(online: Boolean) {
        try {
            if (links.dropEnded(now())) onChange()
            val running = links.running(now())
            unanswered.keys.retainAll(running.map { it.id }.toSet())
            if (!online) return
            val client = storage.pairedClient(api) ?: return
            running.forEach { send(client, it) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            AppLogger.e(TAG, "Live link pass failed", e)
        }
    }

    private suspend fun finish(client: ColotaApi, link: LiveLink) {
        when (val answer = client.endLiveLink(link.id)) {
            // A refusal, 404 above all, means the server has no running link left to end.
            is Answer.Ok, is Answer.Refused -> links.remove(link.id)
            else -> AppLogger.w(TAG, "Ending a live link stopped: $answer")
        }
    }

    private suspend fun send(client: ColotaApi, link: LiveLink) {
        val batch = unanswered[link.id]
            ?: LiveBlocks.next(db.readableDatabase, link, now())?.also { unanswered[link.id] = it }
            ?: return
        when (val answer = client.uploadLive(link.id, batch.blocks)) {
            is Answer.Ok -> {
                val failed = answer.value.filterNot { it in STORED }
                // None of these gets better when sent again, so the link goes on with the next points.
                if (failed.isNotEmpty()) AppLogger.w(TAG, "Live blocks not stored: ${failed.distinct()}")
                answered(link, batch)
            }
            is Answer.Refused -> if (answer.status in GONE) {
                AppLogger.i(TAG, "A live link ended on the server: ${answer.status}")
                unanswered.remove(link.id)
                links.remove(link.id)
                onChange()
            } else {
                AppLogger.w(TAG, "Live blocks refused: ${answer.status}")
                answered(link, batch)
            }
            else -> AppLogger.w(TAG, "Sending live blocks stopped: $answer")
        }
    }

    private fun answered(link: LiveLink, batch: LiveBlocks.Batch) {
        links.sent(link.id, batch.after)
        unanswered.remove(link.id)
    }
}
