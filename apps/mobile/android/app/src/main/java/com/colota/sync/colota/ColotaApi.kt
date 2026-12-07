/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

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
import java.time.LocalDate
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

class Paired(val id: String, val token: String)

/** [email] is the user's, which salts the password. */
class DeviceInfo(val id: String, val name: String, val email: String, val account: String?)

enum class UploadResult(val wire: String) {
    STORED("stored"),
    ALREADY_STORED("already_stored"),
    DELETED("deleted"),
    OVERLAP("overlap"),
    MISSING_KEY_COPY("missing_key_copy"),
    OVER_QUOTA("over_quota"),
    TOO_BIG("too_big"),
    OUT_OF_RANGE("out_of_range"),
    INVALID("invalid"),
    CONFLICT("conflict");

    companion object {
        fun of(wire: String) = entries.firstOrNull { it.wire == wire } ?: throw JSONException("Unknown result")
    }
}

/** One result per item, in the order the items were sent. */
class Uploaded(val keyCopies: List<UploadResult>, val blocks: List<UploadResult>)

/** [wrappedKey] says whether the server holds the recovery key wrapped with the password, so the browser can read. */
class AccountInfo(
    val account: String,
    val generation: Int,
    val cards: List<ByteArray>,
    val firstDay: Int?,
    val lastDay: Int?,
    val wrappedKey: Boolean
)

/** A stored block; [block] is its bytes when the days were read with blocks. */
class StoredBlock(
    val hash: String,
    val generation: Int,
    val series: String,
    val first: Int,
    val last: Int,
    val key: String,
    val block: ByteArray?
)

class StoredDay(val day: Int, val inventory: List<StoredBlock>, val keyCopies: List<ByteArray>, val adoption: ByteArray?)

/** [next] is the first day not sent, null at the end; ask again from it with the same `to`. */
class DaysPage(val days: List<StoredDay>, val next: Int?)

/**
 * Local dates the user moved to the trash, [from] to [to], hiding the points recorded until [trashedAt] (Unix seconds).
 * [due] says the recording phone may delete them for good.
 */
data class TrashEntry(val id: String, val from: LocalDate, val to: LocalDate, val trashedAt: Long, val due: Boolean)

/** A browser's one-time X-Wing public key and its session's name, such as `Firefox on Linux`, null without one. */
class UnlockRequest(val publicKey: ByteArray, val browser: String?)

/**
 * The phone's routes of Colota Server. [baseUrl] is the server's address, [token] the device token from [pair] (null
 * before pairing). Bodies, answers and tokens are never logged, since they hold the pairing code and signed objects.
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
    }

    suspend fun pair(code: String, name: String): Answer<Paired> =
        call("/v1/pair", JSONObject().put("code", code).put("name", name), 201) { json ->
            val token = json.getString("token")
            require(TOKEN.matches(token)) { "Not a device token" }
            Paired(json.getString("id"), token)
        }

    suspend fun device(): Answer<DeviceInfo> = call("/v1/device", null, 200) { json ->
        val account = if (json.isNull("account")) null else json.getString("account")
        DeviceInfo(json.getString("id"), json.getString("name"), json.getString("email"), account)
    }

    /** Removes this phone's device, so its token stops working. */
    suspend fun unpair(): Answer<Unit> = call("/v1/device", null, 204, method = "DELETE") { }

    /** Registering again with the same card is answered like the first time. */
    suspend fun register(card: ByteArray): Answer<Unit> =
        call("/v1/account", JSONObject().put("card", base64(card)), 200, 201) { }

    suspend fun upload(keyCopies: List<ByteArray>, blocks: List<ByteArray>): Answer<Uploaded> {
        val body = JSONObject().put("keyCopies", JSONArray(keyCopies.map(::base64))).put("blocks", JSONArray(blocks.map(::base64)))
        return call("/v1/batches", body, 200) { json ->
            Uploaded(results(json.getJSONArray("keyCopies"), keyCopies), results(json.getJSONArray("blocks"), blocks))
        }
    }

    /** The `deletedAt` of the deleted days. */
    suspend fun delete(request: ByteArray): Answer<Long> =
        call("/v1/deletions", JSONObject().put("request", base64(request)), 200) { json -> json.getLong("deletedAt") }

    suspend fun allowReading(request: ByteArray): Answer<Unit> =
        call("/v1/account/read", JSONObject().put("request", base64(request)), 204) { }

    /** Stores the recovery seed wrapped with the password; [loginKey] proves the password. */
    suspend fun storeWrappedKey(loginKey: ByteArray, wrappedKey: ByteArray): Answer<Unit> {
        val body = JSONObject().put("password", base64(loginKey)).put("wrappedKey", base64(wrappedKey))
        return call("/v1/account/wrapped-key", body, 204, method = "PUT") { }
    }

    suspend fun account(): Answer<AccountInfo> = call("/v1/account", null, 200) { json ->
        AccountInfo(
            json.getString("account"), json.getInt("generation"), json.getJSONArray("cards").bytesList(),
            json.optIntOrNull("firstDay"), json.optIntOrNull("lastDay"), json.getBoolean("wrappedKey")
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

    suspend fun trash(): Answer<List<TrashEntry>> = call("/v1/trash", null, 200) { json ->
        val list = json.getJSONArray("trash")
        List(list.length()) { i ->
            val entry = list.getJSONObject(i)
            val from = date(entry.getString("from"))
            val to = date(entry.getString("to"))
            require(from <= to) { "Trash dates out of order" }
            val id = entry.getString("id")
            // It goes into a path.
            require(id.matches(SERVER_ID)) { "Not a trash ID" }
            TrashEntry(id, from, to, entry.getLong("trashedAt"), entry.getBoolean("due"))
        }
    }

    /** Ends a due trash entry once its points are deleted for good. */
    suspend fun endTrash(id: String): Answer<Unit> {
        require(id.matches(SERVER_ID)) { "Not a trash ID" }
        return call("/v1/trash/$id", null, 204, method = "DELETE", route = "DELETE /v1/trash/:id") { }
    }

    suspend fun unlockRequest(id: String): Answer<UnlockRequest> {
        require(id.matches(SERVER_ID)) { "Not a request ID" }
        return call("/v1/unlock-requests/$id", null, 200, route = "GET /v1/unlock-requests/:id") { json ->
            val browser = if (json.isNull("browser")) null else json.getString("browser")
            UnlockRequest(bytes(json.getString("publicKey")), browser)
        }
    }

    /** Hands the browser of request [id] the recovery seed [sealed] for its one-time key. */
    suspend fun answerUnlock(id: String, sealed: ByteArray): Answer<Unit> {
        require(id.matches(SERVER_ID)) { "Not a request ID" }
        val body = JSONObject().put("sealed", base64(sealed))
        return call("/v1/unlock-requests/$id", body, 204, route = "POST /v1/unlock-requests/:id") { }
    }

    /** Switching again with the same card is answered like the first time. */
    suspend fun switchPhone(card: ByteArray, adoptions: List<ByteArray>): Answer<Unit> {
        val body = JSONObject().put("card", base64(card)).put("adoptions", JSONArray(adoptions.map(::base64)))
        return call("/v1/account/switch", body, 200, 201) { }
    }

    private suspend fun <T> call(
        path: String,
        body: JSONObject?,
        vararg success: Int,
        method: String = if (body == null) "GET" else "POST",
        route: String = "$method ${path.substringBefore('?')}",
        read: (JSONObject) -> T
    ): Answer<T> =
        withContext(Dispatchers.IO) {
            val url = baseUrl.trimEnd('/') + path
            if (!UrlSafety.isValidProtocol(url)) {
                AppLogger.w(TAG, "$route: not sent, a server outside a private network needs HTTPS")
                return@withContext Answer.Retry(0)
            }
            val headers = token?.let { mapOf("Authorization" to "Bearer $it") } ?: emptyMap()
            var connection: HttpURLConnection? = null
            try {
                connection = RequestBuilder.open(URL(url), body == null, headers, clientCert)
                connection.requestMethod = method
                connection.instanceFollowRedirects = false
                if (body != null) RequestBuilder.writeBody(connection, body)
                val status = connection.responseCode
                AppLogger.d(TAG, "$route: $status")
                try {
                    answer(connection, status, success, read)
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

    private fun date(text: String): LocalDate = try {
        LocalDate.parse(text)
    } catch (e: DateTimeException) {
        throw IllegalArgumentException("Not a date")
    }

    private fun dayOf(json: JSONObject): StoredDay {
        val inventory = json.getJSONArray("inventory")
        return StoredDay(
            json.getInt("day"),
            List(inventory.length()) {
                val stored = inventory.getJSONObject(it)
                StoredBlock(
                    stored.getString("hash"), stored.getInt("generation"), stored.getString("series"),
                    stored.getInt("first"), stored.getInt("last"), stored.getString("key"),
                    if (stored.has("block")) bytes(stored.getString("block")) else null
                )
            },
            json.getJSONArray("keyCopies").bytesList(),
            if (json.isNull("adoption")) null else bytes(json.getString("adoption"))
        )
    }

    private fun JSONObject.optIntOrNull(name: String) = if (isNull(name)) null else getInt(name)
    private fun JSONArray.bytesList() = List(length()) { bytes(getString(it)) }
    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
    private fun bytes(text: String) = Base64.getDecoder().decode(text)
}
