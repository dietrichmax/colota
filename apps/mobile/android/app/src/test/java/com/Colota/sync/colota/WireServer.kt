package com.Colota.sync.colota

import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64

/**
 * The routes of Colota Server that pairing, sync, the trash, a takeover and unpairing use, for one account. It keeps what it is
 * sent without checking signatures or the upload rules (that is [RuleServer]) and records every request as it came.
 */
internal class WireServer : AutoCloseable {

    companion object {
        const val EMAIL = "anna@example.com"
    }

    private val requests = mutableListOf<LocalServer.Request>()
    private val devices = mutableMapOf<String, String>()
    private val cards = mutableListOf<ByteArray>()
    private val blocks = mutableMapOf<String, Pair<BlockHeader, ByteArray>>()
    private val copies = mutableListOf<ByteArray>()
    private var wrappedKey = false

    private val server = LocalServer(::answer)
    val url = server.url

    @Synchronized fun requests() = requests.toList()

    @Synchronized private fun answer(request: LocalServer.Request): String {
        requests += request
        val path = request.target.substringBefore('?')
        val body = if (request.body.isEmpty()) JSONObject() else JSONObject(String(request.body))
        if (request.method == "POST" && path == "/v1/pair") return pair()
        val device = devices.getValue(request.headers.getValue("authorization").removePrefix("Bearer "))
        return when ("${request.method} $path") {
            "GET /v1/device" -> ok(JSONObject().put("id", device).put("name", "Phone").put("email", EMAIL)
                .put("account", account()))
            "DELETE /v1/device" -> LocalServer.reply(204)
            "POST /v1/account", "POST /v1/account/switch" -> LocalServer.reply(201, "{}").also {
                cards += b64(body.getString("card"))
            }
            "GET /v1/account" -> if (cards.isEmpty()) LocalServer.reply(404, "{}", LocalServer.PROBLEM) else ok(
                JSONObject().put("account", account()).put("generation", cards.size)
                    .put("cards", JSONArray(cards.map(::base64)))
                    .put("firstDay", blocks.values.minOf { it.first.day })
                    .put("lastDay", blocks.values.maxOf { it.first.day })
                    .put("wrappedKey", wrappedKey)
            )
            "POST /v1/account/read" -> LocalServer.reply(204)
            "PUT /v1/account/wrapped-key" -> LocalServer.reply(204).also { wrappedKey = true }
            "GET /v1/days" -> days(request.target)
            "POST /v1/batches" -> batch(body)
            "GET /v1/trash" -> ok(JSONObject().put("trash", JSONArray()))
            else -> error("No route ${request.method} $path")
        }
    }

    private fun pair(): String {
        val n = devices.size + 1
        devices["token$n"] = "device-$n"
        return LocalServer.reply(201, JSONObject().put("id", "device-$n").put("token", "token$n").toString())
    }

    /** Read only by a takeover, under a read grant, so with the recovery copies. */
    private fun days(target: String): String {
        val query = target.substringAfter('?').split('&').associate { it.substringBefore('=') to it.substringAfter('=') }
        val reader = ColotaObjects.readerId(b64(card(cards.last()).getString("recovery")))
        val days = (query.getValue("from").toInt()..query.getValue("to").toInt()).map { day ->
            JSONObject().put("day", day)
                .put("inventory", JSONArray(blocks.filterValues { it.first.day == day }.map { (hash, block) ->
                    val (header, bytes) = block
                    JSONObject().put("hash", hash).put("generation", header.generation).put("series", header.series)
                        .put("first", header.first).put("last", header.last).put("key", header.key)
                        .put("block", base64(bytes))
                }))
                .put("keyCopies", JSONArray(copies.filter {
                    KeyCopyHeader.fromJson(firstPart(it))!!.let { copy -> copy.day == day && copy.reader == reader }
                }.map(::base64)))
                .put("adoption", JSONObject.NULL)
        }
        return ok(JSONObject().put("days", JSONArray(days)).put("next", JSONObject.NULL))
    }

    private fun batch(body: JSONObject): String {
        fun list(name: String) = body.getJSONArray(name).let { a -> List(a.length()) { b64(a.getString(it)) } }
        val sentCopies = list("keyCopies")
        val sentBlocks = list("blocks")
        copies += sentCopies
        for (bytes in sentBlocks) {
            val header = BlockHeader.fromJson(firstPart(bytes))!!
            header.replaces.forEach(blocks::remove)
            blocks[ColotaObjects.hash(bytes)] = header to bytes
        }
        fun results(items: List<ByteArray>) =
            JSONArray(items.map { JSONObject().put("hash", ColotaObjects.hash(it)).put("result", "stored") })
        return ok(JSONObject().put("keyCopies", results(sentCopies)).put("blocks", results(sentBlocks)))
    }

    private fun account() = card(cards.first()).getString("account")

    private fun card(bytes: ByteArray) = JSONObject(String(Signed.unframe(Signed.unframe(bytes, 2)!![0], 1)!![0]))

    private fun firstPart(signed: ByteArray) = Signed.unframe(Signed.unframe(signed, 2)!![0], 3)!![0]

    private fun ok(json: JSONObject) = LocalServer.reply(200, json.toString())

    override fun close() = server.close()

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    private fun b64(text: String) = Base64.getDecoder().decode(text)
}
