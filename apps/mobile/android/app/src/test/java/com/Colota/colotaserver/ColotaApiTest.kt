package com.Colota.colotaserver

import com.Colota.colotaserver.WireServer.Companion.LINK
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.sync.http.RequestBuilder
import io.mockk.every
import io.mockk.mockkObject
import io.mockk.unmockkObject
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.DataInputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import java.security.MessageDigest
import java.util.Base64
import java.util.Collections
import javax.net.ssl.SSLHandshakeException
import kotlin.concurrent.thread

/** A local server plays Colota Server, so each route is checked against `apps/server/API.md` as sent and as read. */
class ColotaApiTest {

    private class Request(
        val method: String,
        val path: String,
        val authorization: String?,
        val body: JSONObject?,
        val ifNoneMatch: String? = null,
        val userAgent: String? = null
    )
    private class Reply(val status: Int, val body: String = "", val headers: Map<String, String> = emptyMap())

    private val requests: MutableList<Request> = Collections.synchronizedList(mutableListOf())
    @Volatile private var reply = Reply(500)
    private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val baseUrl = "http://127.0.0.1:${server.localPort}/"
    private val api = ColotaApi(baseUrl, "device-token")

    init {
        thread(isDaemon = true) {
            while (!server.isClosed) {
                val socket = try { server.accept() } catch (e: SocketException) { break }
                socket.use { answer(it) }
            }
        }
    }

    @After
    fun stop() = server.close()

    /** Reads one HTTP/1.1 request and writes [reply], closing the connection after it. */
    private fun answer(socket: Socket) {
        val input = DataInputStream(socket.getInputStream().buffered())
        fun line() = generateSequence { input.read().takeIf { it >= 0 } }.takeWhile { it != '\n'.code }
            .map { it.toChar() }.joinToString("").trimEnd('\r')
        val (method, path) = line().split(" ")
        val headers = generateSequence { line().takeIf { it.isNotEmpty() } }
            .associate { it.substringBefore(':').lowercase() to it.substringAfter(':').trim() }
        val body = ByteArray(headers["content-length"]?.toInt() ?: 0).also { input.readFully(it) }.decodeToString()
        val json = body.takeIf { it.isNotEmpty() }?.let(::JSONObject)
        requests += Request(method, path, headers["authorization"], json, headers["if-none-match"], headers["user-agent"])
        val bytes = reply.body.toByteArray()
        val head = buildString {
            append("HTTP/1.1 ${reply.status} Status\r\nConnection: close\r\n")
            if (reply.status != 204) append("Content-Length: ${bytes.size}\r\n")
            reply.headers.forEach { (name, value) -> append("$name: $value\r\n") }
            append("\r\n")
        }
        socket.getOutputStream().apply {
            write(head.toByteArray())
            try { write(bytes) } catch (e: SocketException) { }
            flush()
        }
    }

    @Test
    fun `a request names only the app as its User-Agent, never the phone's model and build`() = runBlocking {
        reply = Reply(201, """{"id":"3f2a","token":"$TOKEN"}""")
        ColotaApi(baseUrl, null).pair("123456", "Pixel 7")
        reply = Reply(204)
        api.unpair()

        assertEquals(listOf("Colota", "Colota"), requests.map { it.userAgent })
    }

    @Test
    fun `pairing sends the code without a token and returns the device's token`() = runBlocking {
        reply = Reply(201, """{"id":"3f2a","token":"$TOKEN"}""")
        val token = (ColotaApi(baseUrl, null).pair("123456", "Pixel 7") as Answer.Ok).value

        assertEquals(TOKEN, token)
        val sent = requests.single()
        assertEquals("POST /v1/pair", "${sent.method} ${sent.path}")
        assertNull(sent.authorization)
        assertEquals("123456", sent.body!!.getString("code"))
        assertEquals("Pixel 7", sent.body.getString("name"))
    }

    @Test
    fun `a token that can't go into a header is not taken, so later calls can't fail on it`() = runBlocking {
        reply = Reply(201, """{"id":"3f2a","token":"a\r\nX-Injected: 1"}""")
        assertEquals(Answer.Retry(201), ColotaApi(baseUrl, null).pair("123456", "Pixel 7"))
    }

    @Test
    fun `device routes carry the token and their bytes as base64`() = runBlocking {
        reply = Reply(201)
        assertEquals(Answer.Ok(Unit), api.register("AQ==", "Ag==", byteArrayOf(3)))
        reply = Reply(200, """{"deletedAt":1764720000}""")
        assertEquals(Answer.Ok(1764720000L), api.delete(20000, 20010))
        reply = Reply(200)
        assertEquals(Answer.Ok(Unit), api.switchPhone(byteArrayOf(4), "BQ=="))
        reply = Reply(204)
        assertEquals(Answer.Ok(Unit), api.storeWrappedKey(byteArrayOf(6), byteArrayOf(7)))
        reply = Reply(200, """{"wrappedKey":"${b64(byteArrayOf(9))}"}""")
        assertArrayEquals(byteArrayOf(9), (api.wrappedKey(byteArrayOf(8)) as Answer.Ok).value)
        reply = Reply(204)
        assertEquals(Answer.Ok(Unit), api.storeStatus(byteArrayOf(10)))
        reply = Reply(204)
        assertEquals(Answer.Ok(Unit), api.unpair())

        assertEquals(
            listOf(
                "POST /v1/account", "POST /v1/deletions", "POST /v1/account/switch", "PUT /v1/account/wrapped-key",
                "POST /v1/account/wrapped-key", "PUT /v1/device/status", "DELETE /v1/device"
            ),
            requests.map { "${it.method} ${it.path}" }
        )
        assertTrue(requests.all { it.authorization == "Bearer device-token" })
        val bodies = requests.map { it.body?.let { body -> body.keys().asSequence().associateWith(body::get) } }
        assertEquals(
            listOf(
                mapOf("account" to "AQ==", "device" to "Ag==", "keyCheck" to "Aw=="),
                mapOf("from" to 20000, "to" to 20010),
                mapOf("password" to b64(byteArrayOf(4)), "device" to b64(byteArrayOf(5))),
                mapOf("password" to b64(byteArrayOf(6)), "wrappedKey" to b64(byteArrayOf(7))),
                mapOf("password" to b64(byteArrayOf(8))),
                mapOf("status" to b64(byteArrayOf(10))),
                null
            ),
            bodies
        )
    }

    @Test
    fun `upload results are matched to the bytes sent, so the phone drops only what the server holds`() = runBlocking {
        val blocks = listOf(byteArrayOf(2), byteArrayOf(3))
        reply = Reply(
            200,
            JSONObject()
                .put("blocks", JSONArray().put(answer(blocks[0], "already_stored")).put(answer(blocks[1], "overlap")))
                .toString()
        )
        val uploaded = (api.upload(blocks) as Answer.Ok).value

        assertEquals(listOf(UploadResult.ALREADY_STORED, UploadResult.OVERLAP), uploaded)
        assertEquals(blocks.map(::b64), requests.single().body!!.getJSONArray("blocks").toList())
    }

    @Test
    fun `results for other bytes or an unknown result are not taken as stored, so the phone keeps its bytes and retries`() =
        runBlocking {
            val block = byteArrayOf(2)
            for (answers in listOf(
                JSONArray().put(answer(byteArrayOf(9), "stored")),
                JSONArray().put(answer(block, "stored_somewhere")),
                JSONArray().put(answer(block, "missing_key_copy")),
                JSONArray()
            )) {
                reply = Reply(200, JSONObject().put("blocks", answers).toString())
                assertEquals(Answer.Retry(200), api.upload(listOf(block)))
            }
        }

    @Test
    fun `account and days are read with nulls for what the server leaves empty`() = runBlocking {
        val info = """{"account":"YWNj","keyCheck":"AQI=","firstDay":null,"lastDay":null"""
        val restore = """"restoreId":"8c0e6a52-4f3b-4d7a-9e21-6b5f0c3d2a18""""
        reply = Reply(200, "$info,\"wrappedKey\":false,$restore}")
        val account = (api.account() as Answer.Ok).value
        assertEquals("YWNj", account.account)
        assertArrayEquals(byteArrayOf(1, 2), account.keyCheck)
        assertNull(account.firstDay)
        assertFalse("The phone asks for the password again", account.wrappedKey)
        assertEquals("8c0e6a52-4f3b-4d7a-9e21-6b5f0c3d2a18", account.restoreId)
        // A server that doesn't say is not taken as holding one, nor as missing one.
        reply = Reply(200, "$info,$restore}")
        assertEquals(Answer.Retry(200), api.account())
        // Nor as never restored, which would keep the phone from comparing its days after a restore.
        reply = Reply(200, "$info,\"wrappedKey\":false}")
        assertEquals(Answer.Retry(200), api.account())

        reply = Reply(200, page(20425, next = "20426"))
        val page = (api.days(20000, 20500, blocks = true) as Answer.Ok).value
        assertEquals("GET /v1/days?from=20000&to=20500&blocks=true", requests.last().let { "${it.method} ${it.path}" })
        assertEquals(20426, page.next)
        val stored = page.days.single().inventory.single()
        assertArrayEquals("b".toByteArray(), stored.block)
        assertEquals("ZA==" to "cw==", stored.device to stored.series)
    }

    @Test
    fun `a listing of the days asks for no blocks and reads an inventory without bytes`() = runBlocking {
        reply = Reply(200, """{"days":[{"day":20425,"inventory":[{"hash":"aA==","device":"ZA==","series":"cw==",""" +
            """"first":1,"last":59}]}],"next":null}""")
        val days = mutableListOf<StoredDay>()
        assertEquals(Answer.Ok(Unit), api.eachDay(20000, 20500, blocks = false) { days += it })
        assertEquals("GET /v1/days?from=20000&to=20500&blocks=false", requests.last().let { "${it.method} ${it.path}" })
        val listed = days.single().inventory.single()
        assertEquals("aA==" to 59, listed.hash to listed.last)
        assertNull(listed.block)
    }

    @Test
    fun `the device's answer names its ID, the account and the email, which a status and a takeover need`() =
        runBlocking {
            reply = Reply(200, """{"id":"dev","email":"anna@example.com","account":"YWNj","minApp":58}""")
            val device = (api.device() as Answer.Ok).value
            assertEquals("The status is bound to this ID", "dev", device.id)
            assertEquals("YWNj", device.account)
            assertEquals("anna@example.com", device.email)
            assertEquals(58, device.minApp)
            reply = Reply(200, """{"id":"dev","email":"anna@example.com","account":null,"minApp":58}""")
            assertNull((api.device() as Answer.Ok).value.account)
            reply = Reply(200, """{"id":"dev","email":"anna@example.com","minApp":58}""")
            assertNull((api.device() as Answer.Ok).value.account)
            // Without the email the phone can't salt the password, so the answer isn't taken.
            reply = Reply(200, """{"id":"dev","account":"YWNj","minApp":58}""")
            assertEquals(Answer.Retry(200), api.device())
        }

    @Test
    fun `the places list is read with its version and none before the first write, and stored on a version`() =
        runBlocking {
            reply = Reply(200, """{"version":0,"places":null}""")
            val none = (api.places() as Answer.Ok).value
            assertEquals("GET /v1/places", requests.last().let { "${it.method} ${it.path}" })
            assertEquals(0L, none.version)
            assertNull(none.sealed)

            reply = Reply(200, """{"version":3,"places":"AQID"}""")
            val stored = (api.places() as Answer.Ok).value
            assertEquals(3L, stored.version)
            assertArrayEquals(byteArrayOf(1, 2, 3), stored.sealed)

            reply = Reply(200, """{"version":4}""")
            assertEquals(Answer.Ok(4L), api.storePlaces(3, byteArrayOf(4, 5)))
            val sent = requests.last()
            assertEquals("PUT /v1/places", "${sent.method} ${sent.path}")
            assertEquals(3L, sent.body!!.getLong("version"))
            assertEquals("BAU=", sent.body.getString("places"))
            // Another writer stored a list since: final for these bytes, the phone merges before it sends again.
            reply = Reply(409, "{}", mapOf("Content-Type" to "application/problem+json"))
            assertEquals(Answer.Refused(409), api.storePlaces(3, byteArrayOf(4, 5)))
        }

    @Test
    fun `the trip edits are read and stored on a version, as the places list`() = runBlocking {
        reply = Reply(200, """{"version":0,"edits":null}""")
        assertNull((api.tripEdits() as Answer.Ok).value!!.sealed)
        assertEquals("GET /v1/trip-edits", requests.last().let { "${it.method} ${it.path}" })
        assertNull(requests.last().ifNoneMatch)

        reply = Reply(200, """{"version":3,"edits":"AQID"}""")
        assertArrayEquals(byteArrayOf(1, 2, 3), (api.tripEdits() as Answer.Ok).value!!.sealed)

        // Named by the hash of the bytes read, a list nobody changed comes back as no list.
        reply = Reply(304)
        assertEquals(Answer.Ok(null), api.tripEdits(ColotaObjects.hash(byteArrayOf(1, 2, 3))))
        assertEquals("\"${ColotaObjects.hash(byteArrayOf(1, 2, 3))}\"", requests.last().ifNoneMatch)

        reply = Reply(200, """{"version":4}""")
        assertEquals(Answer.Ok(4L), api.storeTripEdits(3, byteArrayOf(4, 5)))
        val sent = requests.last()
        assertEquals("PUT /v1/trip-edits", "${sent.method} ${sent.path}")
        assertEquals(3L, sent.body!!.getLong("version"))
        assertEquals("BAU=", sent.body.getString("edits"))
    }

    @Test
    fun `the map layers reach the app as the server sent them, and a server without them refuses`() = runBlocking {
        val layers = """[{"id":"a","type":"raster","url":"https://tiles.example/{z}/{x}/{y}.png?key=secret"}]"""
        reply = Reply(200, """{"layers":$layers}""")
        val read = (api.mapLayers() as Answer.Ok).value
        assertEquals("GET /v1/map/layers", requests.last().let { "${it.method} ${it.path}" })
        assertEquals("https://tiles.example/{z}/{x}/{y}.png?key=secret", JSONArray(read).getJSONObject(0).getString("url"))

        reply = Reply(401, "{}", mapOf("Content-Type" to "application/problem+json"))
        assertEquals(Answer.Refused(401), api.mapLayers())
    }

    @Test
    fun `the trash is read as sealed entries, and named by its tag an unchanged one comes back as no list`() =
        runBlocking {
            val id = "6f1c2b8e-0d4a-4c43-9a51-2f7e8d3b1a90"
            val body = """{"trash":[{"id":"$id","sealed":"AQID","trashedAt":1764500000,"due":true}]}"""
            reply = Reply(200, body, mapOf("ETag" to "\"tag\""))
            val trash = (api.trash() as Answer.Ok).value!!
            assertEquals("GET /v1/trash", requests.last().let { "${it.method} ${it.path}" })
            assertNull(requests.last().ifNoneMatch)
            assertEquals("\"tag\"", trash.tag)
            val entry = trash.entries.single()
            assertEquals(id, entry.id)
            assertArrayEquals(byteArrayOf(1, 2, 3), entry.sealed)
            assertEquals(1764500000L to true, entry.trashedAt to entry.due)

            reply = Reply(304)
            assertEquals(Answer.Ok(null), api.trash(trash.tag))
            assertEquals("\"tag\"", requests.last().ifNoneMatch)
        }

    @Test
    fun `an entry goes up sealed under its ID, and a full trash refuses it by its status`() = runBlocking {
        val id = "6f1c2b8e-0d4a-4c43-9a51-2f7e8d3b1a90"
        reply = Reply(204)
        assertEquals(Answer.Ok(Unit), api.moveToTrash(id, byteArrayOf(1, 2, 3)))
        val sent = requests.last()
        assertEquals("POST /v1/trash", "${sent.method} ${sent.path}")
        val body = sent.body!!
        assertEquals(setOf("id", "sealed"), body.keys().asSequence().toSet())
        assertEquals(id to "AQID", body.getString("id") to body.getString("sealed"))

        reply = Reply(409, "{}", mapOf("Content-Type" to "application/problem+json"))
        assertEquals(Answer.Refused(409), api.moveToTrash(id, byteArrayOf(1, 2, 3)))
    }

    @Test
    fun `an entry is ended by its ID, and an ID that would change the path is never sent`() = runBlocking {
        val id = "6f1c2b8e-0d4a-4c43-9a51-2f7e8d3b1a90"
        reply = Reply(204)
        assertEquals(Answer.Ok(Unit), api.endTrash(id))
        assertEquals("DELETE /v1/trash/$id", requests.last().let { "${it.method} ${it.path}" })
        val escaping = """{"id":"../device","sealed":"AQID","trashedAt":1,"due":true}"""
        reply = Reply(200, """{"trash":[$escaping]}""")
        assertEquals(Answer.Retry(200), api.trash())
        val sent = requests.size
        assertThrows(IllegalArgumentException::class.java) { runBlocking { api.endTrash("../device") } }
        assertEquals(sent, requests.size)
    }

    @Test
    fun `an unlock request is read and answered by its ID, and an ID that would change the path is never sent`() =
        runBlocking {
            val id = "3b9f6c1e-7a24-4d58-9c0b-5e1f2a6d8c47"
            reply = Reply(200, """{"browser":null}""")
            assertEquals(Answer.Ok(null), api.unlockRequest(id))
            reply = Reply(200, """{"browser":"Firefox on Linux"}""")
            assertEquals(Answer.Ok("Firefox on Linux"), api.unlockRequest(id))
            reply = Reply(204)
            assertEquals(Answer.Ok(Unit), api.answerUnlock(id, byteArrayOf(4)))

            assertEquals(
                listOf("GET /v1/unlock-requests/$id", "GET /v1/unlock-requests/$id", "POST /v1/unlock-requests/$id"),
                requests.map { "${it.method} ${it.path}" }
            )
            assertEquals(b64(byteArrayOf(4)), requests.last().body!!.getString("sealed"))
            assertThrows(IllegalArgumentException::class.java) { runBlocking { api.unlockRequest("../device") } }
            assertThrows(IllegalArgumentException::class.java) {
                runBlocking { api.answerUnlock("../device", byteArrayOf(4)) }
            }
            assertEquals(3, requests.size)
        }

    @Test
    fun `a page whose next doesn't move forward is not taken, so paging can't loop without end`() = runBlocking {
        for (next in listOf("20000", "19000", "20501")) {
            reply = Reply(200, page(20425, next))
            assertEquals(Answer.Retry(200), api.days(20000, 20500, blocks = false))
        }
        reply = Reply(200, page(30000, "null"))
        assertEquals(Answer.Retry(200), api.days(20000, 20500, blocks = false))
    }

    @Test
    fun `only the server's own refusals are final, anything a proxy or a redirect says is retried`() = runBlocking {
        reply = refusal(401)
        assertEquals(Answer.Refused(401), api.device())
        reply = refusal(409)
        assertEquals(Answer.Refused(409), api.register("AQ==", "Ag==", byteArrayOf(3)))
        reply = Reply(401, "<html>Proxy login</html>", mapOf("Content-Type" to "text/html"))
        assertEquals(Answer.Retry(401), api.device())
        reply = refusal(408)
        assertEquals(Answer.Retry(408), api.device())
        reply = Reply(301, headers = mapOf("Location" to "${baseUrl}moved"))
        assertEquals(Answer.Retry(301), api.device())
        assertTrue(requests.none { it.path == "/moved" })
        reply = Reply(429, headers = mapOf("Retry-After" to "120"))
        assertEquals(Answer.RateLimited(120), api.device())
        reply = Reply(503)
        assertEquals(Answer.Retry(503), api.device())
        reply = Reply(200, "<html>proxy login</html>")
        assertEquals(Answer.Retry(200), api.device())
        reply = Reply(200, """{"id":"dev","email":"anna@example.com","minApp":58}<html>proxy</html>""")
        assertEquals(Answer.Retry(200), api.device())
        val nobodyListens = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")).use { it.localPort }
        assertEquals(Answer.Retry(0), ColotaApi("http://127.0.0.1:$nobodyListens", "device-token").device())
    }

    @Test
    fun `a client knows whether the server answered at all, an error counting as an answer`() = runBlocking {
        val nobodyListens = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")).use { it.localPort }
        val unreachable = ColotaApi("http://127.0.0.1:$nobodyListens", "device-token")
        unreachable.device()
        assertFalse(unreachable.answered)

        reply = Reply(503)
        val reached = ColotaApi(baseUrl, "device-token")
        reached.device()
        assertTrue(reached.answered)
    }

    @Test
    fun `a day as large as the server allows can be read, a larger answer is retried`() = runBlocking {
        val fullDay = 8 * 1024 * 1024
        reply = Reply(200, page(20425, "null", block = b64(ByteArray(fullDay))))
        assertEquals(fullDay, (api.days(20000, 20500, blocks = true) as Answer.Ok).value.days.single().inventory.single().block!!.size)

        reply = Reply(200, """{"id":"1","name":"x","pad":"${"x".repeat(ColotaApi.MAX_ANSWER_BYTES)}"}""")
        assertEquals(Answer.Retry(200), api.device())
    }

    @Test
    fun `a certificate this phone doesn't trust is told apart, because waiting never fixes it`() = runBlocking {
        mockkObject(RequestBuilder)
        try {
            val untrusted = "java.security.cert.CertPathValidatorException: Trust anchor for certification path not found."
            every { RequestBuilder.open(any(), any(), any(), any()) } throws SSLHandshakeException(untrusted)
            assertEquals(Answer.Retry(0, untrusted = true), ColotaApi("https://colota.example", "device-token").device())

            every { RequestBuilder.open(any(), any(), any(), any()) } throws SSLHandshakeException("Connection reset during handshake")
            assertEquals(Answer.Retry(0), ColotaApi("https://colota.example", "device-token").device())
        } finally {
            unmockkObject(RequestBuilder)
        }
    }

    @Test
    fun `a live link is created for its hours and fed and ended under its ID, which only goes into the path`() =
        runBlocking {
            reply = Reply(201, """{"id":"$LINK","endsAt":"2026-12-11T11:00:00Z"}""")
            assertEquals(Answer.Ok(LINK), api.createLiveLink(1))
            assertEquals("POST /v1/live-links", requests.last().let { "${it.method} ${it.path}" })
            assertEquals(1, requests.last().body!!.getInt("hours"))

            val block = byteArrayOf(7)
            reply = Reply(200, JSONObject().put("blocks", JSONArray().put(answer(block, "over_quota"))).toString())
            assertEquals(listOf(UploadResult.OVER_QUOTA), (api.uploadLive(LINK, listOf(block)) as Answer.Ok).value)
            assertEquals("POST /v1/live-links/$LINK/blocks", requests.last().let { "${it.method} ${it.path}" })
            assertEquals(listOf(b64(block)), requests.last().body!!.getJSONArray("blocks").toList())

            reply = refusal(404)
            assertEquals(Answer.Refused(404), api.endLiveLink(LINK))
            assertEquals("DELETE /v1/live-links/$LINK", requests.last().let { "${it.method} ${it.path}" })
        }

    @Test
    fun `a link ID that isn't one goes into no path and is not taken from the server`() = runBlocking {
        for (id in listOf("../device", "A".repeat(21) + "B", "$LINK=")) {
            assertThrows(IllegalArgumentException::class.java) { runBlocking { api.endLiveLink(id) } }
        }
        reply = Reply(201, """{"id":"../device","endsAt":"2026-12-11T11:00:00Z"}""")
        assertEquals(Answer.Retry(201), api.createLiveLink(1))
        assertEquals(1, requests.size)
    }

    @Test
    fun `a server without HTTPS gets no token, on a private network too, where the address can be another device`() =
        runBlocking {
            // Another way to write 127.0.0.1, so a request that went out would arrive here.
            assertEquals(Answer.Retry(0), ColotaApi("http://127.1:${server.localPort}", "device-token").device())
            assertTrue(requests.isEmpty())
        }

    private fun refusal(status: Int) =
        Reply(status, """{"title":"x","status":$status}""", mapOf("Content-Type" to "application/problem+json; charset=utf-8"))

    private fun page(day: Int, next: String, block: String = "Yg==") =
        """{"days":[{"day":$day,"inventory":[{"hash":"aA==","device":"ZA==","series":"cw==","first":0,"last":59,""" +
            """"block":"$block"}]}],"next":$next}"""

    private fun answer(bytes: ByteArray, result: String) =
        JSONObject().put("hash", b64(MessageDigest.getInstance("SHA-256").digest(bytes))).put("result", result)

    private fun JSONArray.toList() = List(length()) { getString(it) }

    private fun b64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    private companion object {
        const val TOKEN = "uYJ2fH0bq3xWc8mK4sTn1LzR7aPdEe9GvQ6oXyZ_-w0"
    }
}
