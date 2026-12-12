/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.live

import com.Colota.util.AppLogger
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_LIVE_LINKS
import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64

/**
 * A live link this phone feeds: [id] as the server names it (base64url), [key] the link's AES key, which only the link
 * carries, [createdAt] and [endsAt] in Unix seconds and [after] the newest `locations` id sent. An [ending] link sends
 * nothing more while its end still has to reach the server.
 */
class LiveLink(
    val id: String,
    val key: ByteArray,
    val createdAt: Long,
    val endsAt: Long,
    val after: Long,
    val ending: Boolean = false
) {
    fun runs(now: Long) = !ending && endsAt > now

    internal fun with(after: Long = this.after, ending: Boolean = this.ending) =
        LiveLink(id, key, createdAt, endsAt, after, ending)
}

/** The phone's live links, one list in [SecureStorageHelper] under a key that no backup carries. */
class LiveLinks(private val storage: SecureStorageHelper) {

    companion object {
        private const val TAG = "LiveLinks"
        // Every instance shares it: the service, the bridge and the notification's receiver each build their own.
        internal val lock = Any()
    }

    fun all(): List<LiveLink> = synchronized(lock) { read() }

    fun running(now: Long): List<LiveLink> = all().filter { it.runs(now) }

    fun add(link: LiveLink) = update { it + link }

    fun sent(id: String, after: Long) =
        update { links -> links.map { if (it.id == id) it.with(after = after) else it } }

    /** Stops sending to [id], or to every link without one, at once. */
    fun markEnding(id: String? = null) =
        update { links -> links.map { if (id == null || it.id == id) it.with(ending = true) else it } }

    fun remove(id: String) = update { links -> links.filterNot { it.id == id } }

    /** Forgets the links whose time is up, which the server deletes itself; true when one of them was running. */
    fun dropEnded(now: Long): Boolean = synchronized(lock) {
        val links = read()
        val (ended, left) = links.partition { it.endsAt <= now }
        if (ended.isNotEmpty()) write(left)
        ended.any { !it.ending }
    }

    private fun update(change: (List<LiveLink>) -> List<LiveLink>) = synchronized(lock) { write(change(read())) }

    private fun read(): List<LiveLink> =
        try {
            val list = JSONArray(storage.getString(KEY_COLOTA_LIVE_LINKS) ?: "[]")
            List(list.length()) { i ->
                val json = list.getJSONObject(i)
                LiveLink(
                    json.getString("id"), Base64.getDecoder().decode(json.getString("key")), json.getLong("createdAt"),
                    json.getLong("endsAt"), json.getLong("after"), json.getBoolean("ending")
                )
            }
        } catch (e: Exception) {
            // The class alone: a JSON error's message quotes the text, keys included.
            AppLogger.e(TAG, "Live links unreadable, dropped: ${e.javaClass.simpleName}")
            emptyList()
        }

    private fun write(links: List<LiveLink>) {
        val list = JSONArray()
        links.forEach {
            list.put(
                JSONObject().put("id", it.id).put("key", Base64.getEncoder().encodeToString(it.key))
                    .put("createdAt", it.createdAt).put("endsAt", it.endsAt).put("after", it.after)
                    .put("ending", it.ending)
            )
        }
        // A link's key can't be fetched again, so every change is on disk before it returns.
        storage.commitStrings(mapOf(KEY_COLOTA_LIVE_LINKS to list.toString()))
    }
}
