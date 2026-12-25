package com.Colota.colotaserver

import com.Colota.colotaserver.format.BlockHeader
import com.Colota.colotaserver.format.BlockPoint
import com.Colota.colotaserver.format.BlockPoints
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.format.Signed
import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64
import java.util.UUID

/**
 * `POST /v1/account`, which takes any registration, and `POST /v1/batches` with the rules of `storeBlock` in
 * `apps/server/src/history/blocks.ts` that a phone can break by itself, copied by hand. It opens every block with the
 * account's block key, so it notices a replace that would drop a point the server held. For the trash and a restore it
 * also reads back (`GET /v1/account` with its restore ID, `GET /v1/days` in pages of [daysPerPage] days), deletes days
 * as `deleteDays` does and keeps [trash], which the phone can add to; [restoreBackup] puts a [state] back as a restore of a backup does.
 */
internal class RuleServer(
    private val account: String,
    private val device: String,
    private val keyCheck: ByteArray,
    private val blockKey: ByteArray
) : AutoCloseable {

    /** A block not replaced; a summary's [counts] say how many points each of its points stands for. */
    class Stored(val header: BlockHeader, val points: List<BlockPoint>, val bytes: ByteArray, val counts: IntArray?)

    class State(
        val live: Map<String, Stored>,
        val replaced: Set<String>,
        val deletions: Map<Int, Long> = emptyMap(),
        val trash: List<StoredTrash> = emptyList(),
        val restoreId: String = ""
    )

    private var live = mutableMapOf<String, Stored>()
    private var replaced = mutableSetOf<String>()
    private var deletions = mutableMapOf<Int, Long>()
    private var trash = mutableListOf<StoredTrash>()
    private var restoreId = UUID.randomUUID().toString()
    private var uploads = 0
    private var dayReads = 0
    private var deletes = 0
    private val refusals = mutableListOf<String>()
    private val lost = mutableListOf<String>()
    private val stored = mutableListOf<Pair<String, Int>>()

    /** The upload, counted from 1 after [restore], that is stored but answered 503, as when its answer is lost. */
    @Volatile var loseAnswerOf = 0

    /** The delete, counted from 1 after [restore], that deletes but is answered 503. */
    @Volatile var loseDeleteOf = 0

    /** The delete, counted from 1 after [restore], that is refused and deletes nothing. */
    @Volatile var refuseDeleteOf = 0

    /** Answers every upload with 429, as when the phone used up its uploads but may still read. */
    @Volatile var uploadsLimited = false

    /** Answers `POST /v1/trash` with 409, as when the trash holds 1000 entries. */
    @Volatile var trashFull = false

    /** Stores the next entry of `POST /v1/trash` but answers 503, as when the answer is lost. */
    @Volatile var loseTrashAnswer = false

    /** The server's clock, in Unix seconds. */
    @Volatile var now = 0L

    /** Answers every `GET /v1/days` with 429, as when the phone used up its reads. */
    @Volatile var readsLimited = false

    /** Restores this state right after the next `GET /v1/account` has answered, as a restore that lands mid-pass. */
    @Volatile var restoreAfterAccountRead: State? = null

    private val server = LocalServer {
        val path = it.target.substringBefore('?')
        when {
            it.method == "POST" && path == "/v1/account" -> LocalServer.reply(201, "{}")
            path == "/v1/account" -> account().also { restoreAfterAccountRead?.let(::restoreBackup) }
            path == "/v1/days" && readsLimited -> LocalServer.reply(429, "{}", "Retry-After: 60\r\n")
            path == "/v1/days" -> days(it.target.substringAfter('?'))
            path == "/v1/deletions" -> delete(JSONObject(String(it.body)))
            it.method == "GET" && path == "/v1/trash" -> listTrash()
            path.startsWith("/v1/trash/") -> endTrash(path.substringAfterLast('/'))
            uploadsLimited -> LocalServer.reply(429, "{}", "Retry-After: 60\r\n")
            path == "/v1/trash" -> storeTrash(JSONObject(String(it.body)))
            else -> upload(JSONObject(String(it.body)))
        }
    }
    val api = server.api

    @Synchronized fun state() = State(live.toMap(), replaced.toSet(), deletions.toMap(), trash.toList(), restoreId)

    /** Puts [state] back as it was, its restore ID included, as when a test starts again from it. */
    @Synchronized fun restore(state: State) {
        live = state.live.toMutableMap()
        replaced = state.replaced.toMutableSet()
        deletions = state.deletions.toMutableMap()
        trash = state.trash.toMutableList()
        restoreId = state.restoreId
        uploads = 0
        dayReads = 0
        deletes = 0
        refusals.clear()
        lost.clear()
        stored.clear()
    }

    /** Puts [state] back as a restore of a backup does, with a new restore ID. */
    @Synchronized fun restoreBackup(state: State) {
        restoreAfterAccountRead = null
        restore(state)
        restoreId = UUID.randomUUID().toString()
    }

    /** Stores [block], which another phone ID or an import sealed, as the server took it then. */
    @Synchronized fun add(block: ByteArray) {
        val (header, _) = ColotaObjects.openBlock(block, blockKey)!!
        val (points, counts) = open(block)!!
        live[ColotaObjects.hash(block)] = Stored(header, points, block, counts)
    }

    /** Stores [block], sealed under [key] instead of the account's block key, so the phone can't open it. */
    @Synchronized fun addUnreadable(block: ByteArray, key: ByteArray) {
        val (header, _) = ColotaObjects.openBlock(block, key)!!
        live[ColotaObjects.hash(block)] = Stored(header, emptyList(), block, null)
    }

    @Synchronized fun uploads() = uploads

    /** How many pages of `GET /v1/days` were read since [restore]. */
    @Synchronized fun dayReads() = dayReads

    /** Every result other than `stored` and `already_stored`, and every upload that broke the server. */
    @Synchronized fun refusals() = refusals.toList()

    /** Every stored replace that left out a point of a block it replaced. */
    @Synchronized fun lost() = lost.toList()

    /** Every block stored since [restore], as its kind and how many blocks it replaced. */
    @Synchronized fun stored() = stored.toList()

    /** The points the server holds for [day], from every block not replaced but a summary. */
    @Synchronized fun points(day: Int) = blocksOf(day).flatMap { it.points }

    /** The points of [day] in blocks of the phone ID [device]. */
    @Synchronized fun points(day: Int, device: String) =
        blocksOf(day).filter { it.header.device == device }.flatMap { it.points }

    @Synchronized fun blocks(day: Int) = blocksOf(day).map { it.header }

    /** The summaries of [day] not replaced, with their kept points. */
    @Synchronized fun summaries(day: Int) =
        live.values.filter { it.header.day == day && it.header.kind == BlockHeader.SUMMARY }

    /**
     * Every summary that doesn't stand for exactly the points of its day and phone ID, which a year would show
     * instead; another phone ID's or an import's blocks of the day count apart, as the server reads them.
     */
    @Synchronized fun wrongSummaries() = live.values.filter { it.header.kind == BlockHeader.SUMMARY }
        .map { it to points(it.header.day, it.header.device).size }
        .filter { (summary, points) -> summary.counts!!.sum() != points }
        .map { (summary, points) -> "day ${summary.header.day}: ${summary.counts!!.sum()} of $points points" }

    private fun blocksOf(day: Int) =
        live.values.filter { it.header.day == day && it.header.kind != BlockHeader.SUMMARY }

    @Synchronized fun trash() = trash.toList()

    @Synchronized fun trash(entries: List<StoredTrash>) {
        trash = entries.toMutableList()
    }

    @Synchronized private fun account(): String {
        val days = live.values.map { it.header.day }
        val answer = JSONObject().put("account", account).put("keyCheck", Base64.getEncoder().encodeToString(keyCheck))
            .put("firstDay", days.minOrNull() ?: JSONObject.NULL).put("lastDay", days.maxOrNull() ?: JSONObject.NULL)
            .put("wrappedKey", false).put("restoreId", restoreId)
        return LocalServer.reply(200, answer.toString())
    }

    /** The days of the range with blocks, each block's bytes only with `blocks=true`. */
    @Synchronized private fun days(query: String): String {
        dayReads++
        val params = query.split('&').associate { it.substringBefore('=') to it.substringAfter('=') }
        val range = params.getValue("from").toInt()..params.getValue("to").toInt()
        val withBlocks = params["blocks"] == "true"
        val days = live.values.map { it.header.day }.filter { it in range }.distinct().sorted()
        val answer = JSONArray(days.map { day ->
            val inventory = live.filterValues { it.header.day == day }.map { (hash, block) ->
                JSONObject().put("hash", hash).put("device", block.header.device)
                    .put("series", block.header.series).put("first", block.header.first)
                    .put("last", block.header.last).apply {
                        if (withBlocks) put("block", Base64.getEncoder().encodeToString(block.bytes))
                    }
            }
            JSONObject().put("day", day).put("inventory", JSONArray(inventory))
        })
        return LocalServer.reply(200, JSONObject().put("days", answer).put("next", JSONObject.NULL).toString())
    }

    /** `deleteDays`: every block of the days, each day marked at a whole second. */
    @Synchronized private fun delete(json: JSONObject): String {
        if (++deletes == refuseDeleteOf) return LocalServer.reply(400, "{}", LocalServer.PROBLEM)
        val days = json.getInt("from")..json.getInt("to")
        val gone = live.filterValues { it.header.day in days }
        for (day in days) deletions[day] = now
        live.keys.removeAll(gone.keys)
        replaced += gone.keys
        if (deletes == loseDeleteOf) return LocalServer.reply(503)
        return LocalServer.reply(200, JSONObject().put("deletedAt", now).toString())
    }

    @Synchronized private fun listTrash() =
        LocalServer.reply(200, JSONObject().put("trash", JSONArray(trash.map(::trashJson))).toString())

    /** `storeEntry`: an ID stored before keeps its entry. */
    @Synchronized private fun storeTrash(json: JSONObject): String {
        val id = json.getString("id")
        if (trash.none { it.id == id }) {
            if (trashFull) return LocalServer.reply(409, "{}", LocalServer.PROBLEM)
            trash += StoredTrash(id, b64(json.getString("sealed")), now, due = false)
        }
        if (loseTrashAnswer) return LocalServer.reply(503).also { loseTrashAnswer = false }
        return LocalServer.reply(204)
    }

    @Synchronized private fun endTrash(id: String): String {
        val entry = trash.firstOrNull { it.id == id } ?: return LocalServer.reply(404, "{}", LocalServer.PROBLEM)
        if (!entry.due) return LocalServer.reply(409, "{}", LocalServer.PROBLEM)
        trash.remove(entry)
        return LocalServer.reply(204)
    }

    /** One transaction, as on the server: an upload that throws keeps nothing and answers 500. */
    @Synchronized private fun upload(json: JSONObject): String {
        val sentBlocks = json.getJSONArray("blocks").let { a -> List(a.length()) { b64(a.getString(it)) } }
        val upload = ++uploads
        val before = State(live.toMap(), replaced.toSet())
        val blockResults = try {
            sentBlocks.map(::storeBlock)
        } catch (e: Exception) {
            live = before.live.toMutableMap()
            replaced = before.replaced.toMutableSet()
            refusals += "upload $upload broke the server: $e"
            return LocalServer.reply(500)
        }
        if (upload == loseAnswerOf) return LocalServer.reply(503)
        fun results(items: List<ByteArray>, results: List<String>) =
            JSONArray(items.zip(results).map { (item, result) ->
                JSONObject().put("hash", ColotaObjects.hash(item)).put("result", result)
            })
        val answer = JSONObject().put("blocks", results(sentBlocks, blockResults))
        return LocalServer.reply(200, answer.toString())
    }

    private fun storeBlock(bytes: ByteArray): String {
        val hash = ColotaObjects.hash(bytes)
        val header = Signed.unframe(bytes, 3)?.let { BlockHeader.fromJson(it[0]) }
            ?.takeIf { it.kind in listOf(BlockHeader.SYNC, BlockHeader.DAY, BlockHeader.SUMMARY) }
            ?.takeIf { it.account == account && it.device == device }
            ?: return note("invalid")
        val overlapping = live.filter { (_, it) ->
            it.header.device == header.device && it.header.series == header.series && it.header.day == header.day &&
                it.header.first <= header.last && it.header.last >= header.first
        }
        val result = when {
            header.sealed > now + 86_400 -> "out_of_range"
            hash in live || hash in replaced -> "already_stored"
            deletions[header.day]?.let { it > header.sealed } == true -> "deleted"
            overlapping.values.any { it.header.first < header.first || it.header.last > header.last } ||
                overlapping.keys.sorted() != header.replaces.sorted() -> "overlap"
            else -> {
                val (points, counts) = open(bytes) ?: return note("invalid")
                val kept = points.map { it.upload to it.time }.toSet()
                for ((old, block) in overlapping) {
                    // A summary thins the day's points again, so it keeps others than the one it replaces.
                    val dropped = !block.points.all { (it.upload to it.time) in kept }
                    if (header.kind != BlockHeader.SUMMARY && dropped) lost += "$hash dropped a point of $old"
                    live.remove(old)
                    replaced += old
                }
                live[hash] = Stored(header, points, bytes, counts)
                stored += header.kind to overlapping.size
                "stored"
            }
        }
        return note(result)
    }

    private fun note(result: String) = result.also {
        if (it != "stored" && it != "already_stored") refusals += it
    }

    private fun open(block: ByteArray): Pair<List<BlockPoint>, IntArray?>? {
        val (header, plaintext) = ColotaObjects.openBlock(block, blockKey) ?: return null
        // A summary's count and path follow the columns of every block.
        val extra = if (header.kind == BlockHeader.SUMMARY) 2 else 0
        val (points, columns) = BlockPoints.decodeColumns(BlockPoints.unpack(plaintext), extra)
        return points to columns.firstOrNull()
    }

    override fun close() = server.close()

    private fun b64(text: String) = Base64.getDecoder().decode(text)
}
