package com.Colota.colotaserver

import com.Colota.colotaserver.format.BlockHeader
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.format.Signed
import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64

/**
 * The routes of Colota Server that pairing, sync, the trash, a browser unlock, a live link, the device status, the
 * places list, the trip edits, the map layers, a takeover and unpairing use, for one account. It keeps what it is sent
 * without checking passwords or the upload rules (that is [RuleServer]) and records every request as it came.
 */
internal class WireServer : AutoCloseable {

    companion object {
        const val EMAIL = "anna@example.com"
        const val LINK = "z-tfLZrxQA4J7Od8fzFXOg"
    }

    private val requests = mutableListOf<LocalServer.Request>()
    private val devices = mutableMapOf<String, String>()
    private var account: String? = null
    private var keyCheck: String? = null
    private var wrappedKey: String? = null
    private val blocks = mutableMapOf<String, Pair<BlockHeader, ByteArray>>()
    private var places: String? = null
    private var placesVersion = 0

    /** The trip edits as base64, as the browser stores them; `PUT /v1/trip-edits` replaces them. */
    @Volatile var tripEdits: String? = null
    private var tripEditsVersion = 0

    /** What `GET /v1/trash` lists; `POST /v1/trash` adds an entry, `DELETE /v1/trash/:id` removes one. */
    @Volatile var trash = listOf<StoredTrash>()

    private val server = LocalServer(::answer)
    val url = server.url

    @Synchronized fun requests() = requests.toList()

    @Synchronized private fun answer(request: LocalServer.Request): String {
        requests += request
        val path = request.target.substringBefore('?')
        val body = if (request.body.isEmpty()) JSONObject() else JSONObject(String(request.body))
        if (request.method == "POST" && path == "/v1/pair") return pair()
        val device = devices.getValue(request.headers.getValue("authorization").removePrefix("Bearer "))
        if (request.method == "DELETE" && path.startsWith("/v1/trash/")) {
            trash = trash.filterNot { it.id == path.substringAfterLast('/') }
            return LocalServer.reply(204)
        }
        if (path.startsWith("/v1/live-links")) return live(request.method, path, body)
        if (path.startsWith("/v1/unlock-requests/")) {
            if (request.method == "POST") return LocalServer.reply(204)
            return ok(JSONObject().put("browser", "Firefox on Linux"))
        }
        return when ("${request.method} $path") {
            "GET /v1/device" -> ok(JSONObject().put("id", device).put("email", EMAIL)
                .put("account", account ?: JSONObject.NULL).put("server", "0.1.0").put("minApp", 1))
            "DELETE /v1/device" -> LocalServer.reply(204)
            "PUT /v1/device/status" -> LocalServer.reply(204)
            "POST /v1/account" -> LocalServer.reply(201, "{}").also {
                account = body.getString("account")
                keyCheck = body.getString("keyCheck")
            }
            "POST /v1/account/switch" -> LocalServer.reply(200, "{}")
            "GET /v1/account" -> if (account == null) LocalServer.reply(404, "{}", LocalServer.PROBLEM) else ok(
                JSONObject().put("account", account).put("keyCheck", keyCheck)
                    .put("firstDay", blocks.values.minOfOrNull { it.first.day } ?: JSONObject.NULL)
                    .put("lastDay", blocks.values.maxOfOrNull { it.first.day } ?: JSONObject.NULL)
                    .put("wrappedKey", wrappedKey != null).put("restoreId", "8c0e6a52-4f3b-4d7a-9e21-6b5f0c3d2a18")
            )
            "PUT /v1/account/wrapped-key" -> LocalServer.reply(204).also { wrappedKey = body.getString("wrappedKey") }
            "POST /v1/account/wrapped-key" -> ok(JSONObject().put("wrappedKey", wrappedKey))
            "GET /v1/days" -> days(request.target)
            "POST /v1/batches" -> batch(body)
            "GET /v1/trash" -> ok(JSONObject().put("trash", JSONArray(trash.map(::trashJson))))
            "POST /v1/trash" -> LocalServer.reply(204).also {
                trash += StoredTrash(body.getString("id"), b64(body.getString("sealed")), Long.MAX_VALUE, due = false)
            }
            "POST /v1/deletions" -> delete(body)
            "GET /v1/places" -> ok(JSONObject().put("version", placesVersion).put("places", places ?: JSONObject.NULL))
            "PUT /v1/places" -> {
                places = body.getString("places")
                ok(JSONObject().put("version", ++placesVersion))
            }
            "GET /v1/trip-edits" ->
                ok(JSONObject().put("version", tripEditsVersion).put("edits", tripEdits ?: JSONObject.NULL))
            "PUT /v1/trip-edits" -> {
                tripEdits = body.getString("edits")
                ok(JSONObject().put("version", ++tripEditsVersion))
            }
            "GET /v1/map/layers" -> ok(JSONObject().put("layers", JSONArray()))
            else -> error("No route ${request.method} $path")
        }
    }

    /** One live link; its blocks are stored as sent, since only the link's key opens them. */
    private fun live(method: String, path: String, body: JSONObject): String = when {
        method == "POST" && path == "/v1/live-links" -> LocalServer.reply(
            201, JSONObject().put("id", LINK)
                .put("endsAt", "2026-12-11T${10 + body.getInt("hours")}:00:00Z").toString()
        )
        method == "POST" && path == "/v1/live-links/$LINK/blocks" -> {
            val sent = body.getJSONArray("blocks").let { a -> List(a.length()) { b64(a.getString(it)) } }
            ok(JSONObject().put("blocks", JSONArray(sent.map {
                JSONObject().put("hash", ColotaObjects.hash(it)).put("result", "stored")
            })))
        }
        method == "DELETE" && path == "/v1/live-links/$LINK" -> LocalServer.reply(204)
        else -> error("No route $method $path")
    }

    private fun pair(): String {
        val n = devices.size + 1
        devices["token$n"] = "device-$n"
        return LocalServer.reply(201, JSONObject().put("id", "device-$n").put("token", "token$n").toString())
    }

    /** Every day of the range with blocks, in one page, their bytes only with `blocks=true`. */
    private fun days(target: String): String {
        val query = target.substringAfter('?').split('&').associate { it.substringBefore('=') to it.substringAfter('=') }
        val range = query.getValue("from").toInt()..query.getValue("to").toInt()
        val withBlocks = query["blocks"] == "true"
        val days = blocks.values.map { it.first.day }.filter { it in range }.distinct().sorted().map { day ->
            JSONObject().put("day", day)
                .put("inventory", JSONArray(blocks.filterValues { it.first.day == day }.map { (hash, block) ->
                    val (header, bytes) = block
                    JSONObject().put("hash", hash).put("device", header.device).put("series", header.series)
                        .put("first", header.first).put("last", header.last)
                        .apply { if (withBlocks) put("block", base64(bytes)) }
                }))
        }
        return ok(JSONObject().put("days", JSONArray(days)).put("next", JSONObject.NULL))
    }

    private fun batch(body: JSONObject): String {
        val sent = body.getJSONArray("blocks").let { a -> List(a.length()) { b64(a.getString(it)) } }
        for (bytes in sent) {
            val header = BlockHeader.fromJson(Signed.unframe(bytes, 3)!![0])!!
            header.replaces.forEach(blocks::remove)
            blocks[ColotaObjects.hash(bytes)] = header to bytes
        }
        val results = JSONArray(sent.map { JSONObject().put("hash", ColotaObjects.hash(it)).put("result", "stored") })
        return ok(JSONObject().put("blocks", results))
    }

    private fun delete(body: JSONObject): String {
        val days = body.getInt("from")..body.getInt("to")
        blocks.values.removeAll { it.first.day in days }
        return ok(JSONObject().put("deletedAt", 0))
    }

    private fun ok(json: JSONObject) = LocalServer.reply(200, json.toString())

    override fun close() = server.close()

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    private fun b64(text: String) = Base64.getDecoder().decode(text)
}
