/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver

import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.sync.http.RequestBuilder
import com.Colota.sync.http.ResponseReader
import com.Colota.sync.http.UrlSafety
import com.Colota.sync.http.parseRetryAfter
import com.Colota.sync.http.tls.TlsFailure
import com.Colota.util.AppLogger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.time.DateTimeException
import java.time.Instant
import java.util.Base64
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLSocketFactory

/** One answer from Colota Server, as `apps/server/API.md` describes it. */
sealed class Answer<out T> {
    data class Ok<T>(val value: T) : Answer<T>()

    /** The server's own 4xx other than 429. The same request again gets the same answer; [status] says why. */
    data class Refused(val status: Int) : Answer<Nothing>()

    data class RateLimited(val retryAfterSeconds: Long?) : Answer<Nothing>()

    /**
     * No answer, a 5xx, a redirect, an answer this app can't read or a 4xx from something other than the server:
     * send the same bytes again later. [status] is 0 without one. [untrusted] means this phone doesn't trust the
     * server's certificate, which no retry fixes until its CA is imported.
     */
    data class Retry(val status: Int, val untrusted: Boolean = false) : Answer<Nothing>()
}

/**
 * [id] is the server's ID of this device, which binds its status; [email] is the user's and salts the password.
 * [minApp] is the lowest version code of the app the server works with.
 */
class DeviceInfo(val id: String, val email: String, val account: String?, val minApp: Int)

enum class UploadResult(val wire: String) {
    STORED("stored"),
    ALREADY_STORED("already_stored"),
    DELETED("deleted"),
    OVERLAP("overlap"),
    OVER_QUOTA("over_quota"),
    TOO_BIG("too_big"),
    OUT_OF_RANGE("out_of_range"),
    INVALID("invalid");

    companion object {
        fun of(wire: String) = entries.firstOrNull { it.wire == wire } ?: throw JSONException("Unknown result")
    }
}

/**
 * [keyCheck] tells whether a seed is the account's. [wrappedKey] says whether the server holds the seed wrapped with
 * the password, so a browser or a new phone can read with the password alone. [restoreId] changes with every restore
 * of a backup, which puts the blocks back as they were then.
 */
class AccountInfo(
    val account: String,
    val keyCheck: ByteArray,
    val firstDay: Int?,
    val lastDay: Int?,
    val wrappedKey: Boolean,
    val restoreId: String
)

/** A stored block of the phone ID [device]; [block] is its bytes when the days were read with blocks. */
class StoredBlock(
    val hash: String,
    val device: String,
    val series: String,
    val first: Int,
    val last: Int,
    val block: ByteArray?
)

class StoredDay(val day: Int, val inventory: List<StoredBlock>)

/** [next] is the first day not sent, null at the end; ask again from it with the same `to`. */
class DaysPage(val days: List<StoredDay>, val next: Int?)

/**
 * A trash entry as the server holds it, hiding points recorded until [trashedAt] (Unix seconds). [due] says the
 * recording phone may delete them for good.
 */
class StoredTrash(val id: String, val sealed: ByteArray, val trashedAt: Long, val due: Boolean)

/** The account's trash; [tag] is the answer's `ETag`. */
class TrashList(val tag: String?, val entries: List<StoredTrash>)

/** A live link the server created: [id] in base64url, [endsAt] in Unix seconds. */
class CreatedLiveLink(val id: String, val endsAt: Long)

/** The account's sealed places or trip edits, null before the first write; [version] counts the writes. */
class StoredList(val version: Long, val sealed: ByteArray?)

/**
 * The phone's routes of Colota Server. [baseUrl] is the server's address, [token] the device token from [pair] (null
 * before pairing). Bodies, answers and tokens are never logged, since they hold the pairing code, passwords and blocks.
 */
class ColotaApi(
    private val baseUrl: String,
    private val token: String?,
    private val clientCert: () -> SSLSocketFactory? = { null }
) {

    companion object {
        private const val TAG = "ColotaApi"
        // A day of up to 8 MiB of blocks comes alone on a page, which base64 and JSON make about 11 MiB.
        internal const val MAX_ANSWER_BYTES = 12 * 1024 * 1024
        private val TOKEN = Regex("[A-Za-z0-9_-]{1,64}")
        private val SERVER_ID = Regex("[0-9a-f-]{36}")
        // 16 bytes in base64url without padding, as the server takes a link ID.
        private val LINK_ID = Regex("[A-Za-z0-9_-]{21}[AQgw]")
    }

    /** Whether the server answered any request of this client, whatever the status. */
    @Volatile var answered = false
        private set

    /** The device token. */
    suspend fun pair(code: String, name: String): Answer<String> =
        call("/v1/pair", JSONObject().put("code", code).put("name", name), 201) { json ->
            val token = json.getString("token")
            require(TOKEN.matches(token)) { "Not a device token" }
            token
        }

    suspend fun device(): Answer<DeviceInfo> = call("/v1/device", null, 200) { json ->
        val account = if (json.isNull("account")) null else json.getString("account")
        DeviceInfo(json.getString("id"), json.getString("email"), account, json.getInt("minApp"))
    }

    /** Replaces this device's status, sealed by `ColotaObjects.sealStatus`. */
    suspend fun storeStatus(sealed: ByteArray): Answer<Unit> =
        call("/v1/device/status", JSONObject().put("status", base64(sealed)), 204, method = "PUT") { }

    /** Removes this phone's device, so its token stops working. */
    suspend fun unpair(): Answer<Unit> = call("/v1/device", null, 204, method = "DELETE") { }

    /** Registers the base64 [account] and phone ID [device]; the same body again is answered like the first time. */
    suspend fun register(account: String, device: String, keyCheck: ByteArray): Answer<Unit> {
        val body = JSONObject().put("account", account).put("device", device).put("keyCheck", base64(keyCheck))
        return call("/v1/account", body, 200, 201) { }
    }

    /** One result per block, in the order sent. */
    suspend fun upload(blocks: List<ByteArray>): Answer<List<UploadResult>> =
        call("/v1/batches", JSONObject().put("blocks", JSONArray(blocks.map(::base64))), 200) { json ->
            results(json.getJSONArray("blocks"), blocks)
        }

    /** Deletes the UTC days [from] to [to]; answers their `deletedAt`. */
    suspend fun delete(from: Int, to: Int): Answer<Long> =
        call("/v1/deletions", JSONObject().put("from", from).put("to", to), 200) { json -> json.getLong("deletedAt") }

    /** Stores the seed wrapped with the password; [loginKey] proves the password. */
    suspend fun storeWrappedKey(loginKey: ByteArray, wrappedKey: ByteArray): Answer<Unit> {
        val body = JSONObject().put("password", base64(loginKey)).put("wrappedKey", base64(wrappedKey))
        return call("/v1/account/wrapped-key", body, 204, method = "PUT") { }
    }

    /** The seed wrapped with the password, for a switch; [loginKey] proves the password. */
    suspend fun wrappedKey(loginKey: ByteArray): Answer<ByteArray> =
        call("/v1/account/wrapped-key", JSONObject().put("password", base64(loginKey)), 200) { json ->
            bytes(json.getString("wrappedKey"))
        }

    suspend fun account(): Answer<AccountInfo> = call("/v1/account", null, 200) { json ->
        AccountInfo(
            json.getString("account"), bytes(json.getString("keyCheck")), json.optIntOrNull("firstDay"),
            json.optIntOrNull("lastDay"), json.getBoolean("wrappedKey"), json.getString("restoreId")
        )
    }

    suspend fun days(from: Int, to: Int, blocks: Boolean): Answer<DaysPage> =
        call("/v1/days?from=$from&to=$to&blocks=$blocks", null, 200) { json ->
            val list = json.getJSONArray("days")
            val days = List(list.length()) { dayOf(list.getJSONObject(it)) }
            val next = json.optIntOrNull("next")
            // A next that doesn't move forward would make the caller ask for the same page without end.
            require(days.all { it.day in from..to } && (next == null || next in from + 1..to)) { "Days out of range" }
            DaysPage(days, next)
        }

    /**
     * Every day from [from] to [to] with its inventory, with [blocks] also each block's bytes, page by page; stops at
     * the first answer other than Ok.
     */
    suspend fun eachDay(from: Int, to: Int, blocks: Boolean = true, each: (StoredDay) -> Unit): Answer<Unit> {
        var at = from
        while (true) {
            val page = when (val answer = days(at, to, blocks)) {
                is Answer.Ok -> answer.value
                is Answer.Refused -> return answer
                is Answer.RateLimited -> return answer
                is Answer.Retry -> return answer
            }
            page.days.forEach(each)
            at = page.next ?: return Answer.Ok(Unit)
        }
    }

    /** The trash, or null while it is still the list whose [TrashList.tag] is [known]. */
    suspend fun trash(known: String? = null): Answer<TrashList?> {
        val headers = known?.let { mapOf("If-None-Match" to it) } ?: emptyMap()
        var tag: String? = null
        return call("/v1/trash", null, 200, headers = headers, unchanged = { null }, tagged = { tag = it }) { json ->
            val list = json.getJSONArray("trash")
            TrashList(tag, List(list.length()) { i ->
                val entry = list.getJSONObject(i)
                val id = entry.getString("id")
                // It goes into a path.
                require(id.matches(SERVER_ID)) { "Not a trash ID" }
                val sealed = bytes(entry.getString("sealed"))
                StoredTrash(id, sealed, entry.getLong("trashedAt"), entry.getBoolean("due"))
            })
        }
    }

    /**
     * Stores trash entry [id], sealed by `ColotaObjects.sealTrash`; the same ID again changes nothing. 409 while the
     * trash is full.
     */
    suspend fun moveToTrash(id: String, sealed: ByteArray): Answer<Unit> =
        call("/v1/trash", JSONObject().put("id", id).put("sealed", base64(sealed)), 204) { }

    /** Ends a due trash entry. */
    suspend fun endTrash(id: String): Answer<Unit> {
        require(id.matches(SERVER_ID)) { "Not a trash ID" }
        return call("/v1/trash/$id", null, 204, method = "DELETE", route = "DELETE /v1/trash/:id") { }
    }

    /** The name of the browser that made request [id], such as `Firefox on Linux`, null without one. */
    suspend fun unlockRequest(id: String): Answer<String?> {
        require(id.matches(SERVER_ID)) { "Not a request ID" }
        return call("/v1/unlock-requests/$id", null, 200, route = "GET /v1/unlock-requests/:id") { json ->
            if (json.isNull("browser")) null else json.getString("browser")
        }
    }

    /** Hands the browser of request [id] the seed [sealed] for its one-time key. */
    suspend fun answerUnlock(id: String, sealed: ByteArray): Answer<Unit> {
        require(id.matches(SERVER_ID)) { "Not a request ID" }
        val body = JSONObject().put("sealed", base64(sealed))
        return call("/v1/unlock-requests/$id", body, 204, route = "POST /v1/unlock-requests/:id") { }
    }

    /** Makes this device the recording phone with the new phone ID [device]; the same switch again answers alike. */
    suspend fun switchPhone(loginKey: ByteArray, device: String): Answer<Unit> {
        val body = JSONObject().put("password", base64(loginKey)).put("device", device)
        return call("/v1/account/switch", body, 200, 201) { }
    }

    /** A live link for [hours] (1, 8 or 24); 409 while 3 of the user's links run. */
    suspend fun createLiveLink(hours: Int): Answer<CreatedLiveLink> =
        call("/v1/live-links", JSONObject().put("hours", hours), 201) { json ->
            val id = json.getString("id")
            require(id.matches(LINK_ID)) { "Not a link ID" }
            CreatedLiveLink(id, instant(json.getString("endsAt")))
        }

    /** One result per block, in the order sent; 404 once the link ended. */
    suspend fun uploadLive(id: String, blocks: List<ByteArray>): Answer<List<UploadResult>> {
        require(id.matches(LINK_ID)) { "Not a link ID" }
        val body = JSONObject().put("blocks", JSONArray(blocks.map(::base64)))
        return call("/v1/live-links/$id/blocks", body, 200, route = "POST /v1/live-links/:id/blocks") { json ->
            results(json.getJSONArray("blocks"), blocks)
        }
    }

    /** Ends a live link and deletes its blocks; 404 once it ended. */
    suspend fun endLiveLink(id: String): Answer<Unit> {
        require(id.matches(LINK_ID)) { "Not a link ID" }
        return call("/v1/live-links/$id", null, 204, method = "DELETE", route = "DELETE /v1/live-links/:id") { }
    }

    suspend fun places(): Answer<StoredList> = list("/v1/places", "places")

    /** Replaces the list read at [version] and answers the new version; 409 when another writer stored one since. */
    suspend fun storePlaces(version: Long, sealed: ByteArray): Answer<Long> =
        storeList("/v1/places", "places", version, sealed)

    /** The trip edits, or null while they are still the sealed bytes whose [ColotaObjects.hash] is [known]. */
    suspend fun tripEdits(known: String? = null): Answer<StoredList?> {
        val headers = known?.let { mapOf("If-None-Match" to "\"$it\"") } ?: emptyMap()
        return call("/v1/trip-edits", null, 200, headers = headers, unchanged = { null }) { json ->
            storedList(json, "edits")
        }
    }

    suspend fun storeTripEdits(version: Long, sealed: ByteArray): Answer<Long> =
        storeList("/v1/trip-edits", "edits", version, sealed)

    private suspend fun list(path: String, field: String): Answer<StoredList> =
        call(path, null, 200) { json -> storedList(json, field) }

    private fun storedList(json: JSONObject, field: String) =
        StoredList(json.getLong("version"), if (json.isNull(field)) null else bytes(json.getString(field)))

    private suspend fun storeList(path: String, field: String, version: Long, sealed: ByteArray): Answer<Long> {
        val body = JSONObject().put("version", version).put(field, base64(sealed))
        return call(path, body, 200, method = "PUT") { json -> json.getLong("version") }
    }

    private suspend fun <T> call(
        path: String,
        body: JSONObject?,
        vararg success: Int,
        method: String = if (body == null) "GET" else "POST",
        route: String = "$method ${path.substringBefore('?')}",
        headers: Map<String, String> = emptyMap(),
        unchanged: (() -> T)? = null,
        tagged: (String?) -> Unit = {},
        read: (JSONObject) -> T
    ): Answer<T> =
        withContext(Dispatchers.IO) {
            val url = baseUrl.trimEnd('/') + path
            if (!UrlSafety.isHttpsOrLoopback(url)) {
                AppLogger.w(TAG, "$route: not sent, the server needs HTTPS")
                return@withContext Answer.Retry(0)
            }
            val auth = token?.let { mapOf("Authorization" to "Bearer $it") } ?: emptyMap()
            var connection: HttpURLConnection? = null
            try {
                connection = RequestBuilder.open(URL(url), body == null, headers + auth, clientCert)
                connection.requestMethod = method
                connection.instanceFollowRedirects = false
                if (body != null) RequestBuilder.writeBody(connection, body)
                val status = connection.responseCode
                answered = true
                AppLogger.d(TAG, "$route: $status")
                try {
                    if (status == 304 && unchanged != null) {
                        Answer.Ok(unchanged())
                    } else {
                        tagged(connection.getHeaderField("ETag"))
                        answer(connection, status, success, read)
                    }
                } finally {
                    ResponseReader.discardBody(connection)
                }
            } catch (e: IOException) {
                val reason = when (e) {
                    is SSLHandshakeException -> TlsFailure.describe(e, clientCert() != null)
                    else -> e.javaClass.simpleName
                }
                AppLogger.w(TAG, "$route: no answer: $reason")
                Answer.Retry(0, untrusted = e is SSLHandshakeException && TlsFailure.serverNotTrusted(e))
            } finally {
                connection?.disconnect()
            }
        }

    private fun <T> answer(connection: HttpURLConnection, status: Int, success: IntArray, read: (JSONObject) -> T): Answer<T> {
        val fromServer = connection.contentType?.startsWith("application/problem+json") == true
        return when {
            status in success -> try {
                Answer.Ok(read(JSONObject(readBounded(connection).ifEmpty { "{}" })))
            } catch (e: Exception) {
                if (e !is JSONException && e !is IllegalArgumentException) throw e
                AppLogger.e(TAG, "$status answer not readable: ${e.javaClass.simpleName}")
                Answer.Retry(status)
            }
            status == 429 -> Answer.RateLimited(parseRetryAfter(connection.getHeaderField("Retry-After"), System.currentTimeMillis()))
            // A proxy's 4xx says nothing about the request, so only the server's own refusals are final.
            status in 400..499 && status != 408 && fromServer -> Answer.Refused(status)
            else -> Answer.Retry(status)
        }
    }

    private fun readBounded(connection: HttpURLConnection): String {
        val out = ByteArrayOutputStream()
        connection.inputStream.use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                out.write(buffer, 0, read)
                require(out.size() <= MAX_ANSWER_BYTES) { "Answer too large" }
            }
        }
        return out.toString(Charsets.UTF_8.name())
    }

    /** The results in the order sent, after checking that each answers for the bytes that were sent in its place. */
    private fun results(answers: JSONArray, sent: List<ByteArray>): List<UploadResult> {
        require(answers.length() == sent.size) { "Wrong number of results" }
        return sent.mapIndexed { i, bytes ->
            val answer = answers.getJSONObject(i)
            require(answer.getString("hash") == ColotaObjects.hash(bytes)) {
                "A result is for other bytes"
            }
            UploadResult.of(answer.getString("result"))
        }
    }

    private fun instant(text: String): Long = try {
        Instant.parse(text).epochSecond
    } catch (e: DateTimeException) {
        throw IllegalArgumentException("Not a time")
    }

    private fun dayOf(json: JSONObject): StoredDay {
        val inventory = json.getJSONArray("inventory")
        return StoredDay(
            json.getInt("day"),
            List(inventory.length()) {
                val stored = inventory.getJSONObject(it)
                StoredBlock(
                    stored.getString("hash"), stored.getString("device"), stored.getString("series"),
                    stored.getInt("first"), stored.getInt("last"),
                    if (stored.has("block")) bytes(stored.getString("block")) else null
                )
            }
        )
    }

    private fun JSONObject.optIntOrNull(name: String) = if (isNull(name)) null else getInt(name)
    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
    private fun bytes(text: String) = Base64.getDecoder().decode(text)
}
