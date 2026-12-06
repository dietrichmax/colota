package com.Colota.sync.colota

import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64

/**
 * `POST /v1/account`, which takes any card, and `POST /v1/batches` with the rules of `storeBlock` and `storeKeyCopy`
 * in `apps/server/src/blocks.ts` that a phone can break by itself, copied by hand. It opens every block with the
 * phone's `kem` copies, so it notices a replace that would drop a point the server held. For the trash it also reads
 * back (`GET /v1/account`, one page of `GET /v1/days`), deletes days as `deleteDays` does and keeps [trash].
 */
internal class RuleServer(
    private val card: Card,
    private val kemSeed: ByteArray,
    private val cardBytes: ByteArray = ByteArray(0)
) : AutoCloseable {

    /** A block not replaced; a summary's [counts] say how many points each of its points stands for. */
    class Stored(val header: BlockHeader, val points: List<BlockPoint>, val bytes: ByteArray, val counts: IntArray?)

    class Copy(val header: KeyCopyHeader, val bytes: ByteArray)

    class State(
        val copies: Map<Pair<String, String>, Copy>,
        val live: Map<String, Stored>,
        val replaced: Set<String>,
        val deletions: Map<Int, Long> = emptyMap(),
        val trash: List<TrashEntry> = emptyList()
    )

    private val kemReader = readerId(card.kem)
    private val recoveryReader = readerId(card.recovery)
    private val signer = b64(card.sign)

    private var copies = mutableMapOf<Pair<String, String>, Copy>()
    private var live = mutableMapOf<String, Stored>()
    private var replaced = mutableSetOf<String>()
    private var deletions = mutableMapOf<Int, Long>()
    private var trash = mutableListOf<TrashEntry>()
    private var uploads = 0
    private var deletes = 0
    private val refusals = mutableListOf<String>()
    private val lost = mutableListOf<String>()
    private val stored = mutableListOf<Pair<String, Int>>()

    /** The upload, counted from 1 after [restore], that is stored but answered 503, as when its answer is lost. */
    @Volatile var loseAnswerOf = 0

    /** The delete, counted from 1 after [restore], that deletes but is answered 503. */
    @Volatile var loseDeleteOf = 0

    /** Answers every upload with 429, as when the phone used up its uploads but may still read. */
    @Volatile var uploadsLimited = false

    /** The server's clock, in Unix seconds. */
    @Volatile var now = 0L

    private val server = LocalServer {
        val path = it.target.substringBefore('?')
        when {
            it.method == "POST" && path == "/v1/account" -> LocalServer.reply(201, "{}")
            path == "/v1/account" -> account()
            path == "/v1/days" -> days(it.target.substringAfter('?'))
            path == "/v1/deletions" -> delete(JSONObject(String(it.body)))
            it.method == "GET" && path == "/v1/trash" -> listTrash()
            path.startsWith("/v1/trash/") -> endTrash(path.substringAfterLast('/'))
            uploadsLimited -> LocalServer.reply(429, "{}", "Retry-After: 60\r\n")
            else -> upload(JSONObject(String(it.body)))
        }
    }
    val api = server.api

    @Synchronized fun state() = State(copies.toMap(), live.toMap(), replaced.toSet(), deletions.toMap(), trash.toList())

    @Synchronized fun restore(state: State) {
        copies = state.copies.toMutableMap()
        live = state.live.toMutableMap()
        replaced = state.replaced.toMutableSet()
        deletions = state.deletions.toMutableMap()
        trash = state.trash.toMutableList()
        uploads = 0
        deletes = 0
        refusals.clear()
        lost.clear()
        stored.clear()
    }

    @Synchronized fun uploads() = uploads

    /** Every result other than `stored` and `already_stored`, and every upload that broke the server. */
    @Synchronized fun refusals() = refusals.toList()

    /** Every stored replace that left out a point of a block it replaced. */
    @Synchronized fun lost() = lost.toList()

    /** Every block stored since [restore], as its kind and how many blocks it replaced. */
    @Synchronized fun stored() = stored.toList()

    /** The points the server holds for [day], from every block not replaced but a summary. */
    @Synchronized fun points(day: Int) = blocksOf(day).flatMap { it.points }

    @Synchronized fun blocks(day: Int) = blocksOf(day).map { it.header }

    /** The summaries of [day] not replaced, with their kept points. */
    @Synchronized fun summaries(day: Int) =
        live.values.filter { it.header.day == day && it.header.kind == BlockHeader.SUMMARY }

    /** Every summary that doesn't stand for exactly the points of its day, which a year would show instead. */
    @Synchronized fun wrongSummaries() = live.values.filter { it.header.kind == BlockHeader.SUMMARY }
        .filter { it.counts!!.sum() != points(it.header.day).size }
        .map { "day ${it.header.day}: ${it.counts!!.sum()} of ${points(it.header.day).size} points" }

    private fun blocksOf(day: Int) =
        live.values.filter { it.header.day == day && it.header.kind != BlockHeader.SUMMARY }

    @Synchronized fun trash() = trash.toList()

    @Synchronized fun trash(entries: List<TrashEntry>) {
        trash = entries.toMutableList()
    }

    @Synchronized private fun account(): String {
        val days = live.values.map { it.header.day }
        val answer = JSONObject().put("account", card.account).put("generation", card.generation)
            .put("cards", JSONArray(listOf(Base64.getEncoder().encodeToString(cardBytes))))
            .put("firstDay", days.minOrNull() ?: JSONObject.NULL).put("lastDay", days.maxOrNull() ?: JSONObject.NULL)
            .put("wrappedKey", false)
        return LocalServer.reply(200, answer.toString())
    }

    /** Every day of the range in one page, with the `kem` copies only, as for the recording phone. */
    @Synchronized private fun days(query: String): String {
        val params = query.split('&').associate { it.substringBefore('=') to it.substringAfter('=') }
        val range = params.getValue("from").toInt()..params.getValue("to").toInt()
        val days = (live.values.map { it.header.day } + copies.values.map { it.header.day }).filter { it in range }
        val answer = JSONArray(days.distinct().sorted().map { day ->
            val inventory = live.filterValues { it.header.day == day }.map { (hash, block) ->
                JSONObject().put("hash", hash).put("generation", block.header.generation)
                    .put("series", block.header.series).put("first", block.header.first)
                    .put("last", block.header.last).put("key", block.header.key)
                    .put("block", Base64.getEncoder().encodeToString(block.bytes))
            }
            val dayCopies = copies.values.filter { it.header.reader == kemReader && copyDay(it, range) == day }
                .map { Base64.getEncoder().encodeToString(it.bytes) }
            JSONObject().put("day", day).put("inventory", JSONArray(inventory)).put("keyCopies", JSONArray(dayCopies))
                .put("adoption", JSONObject.NULL)
        })
        return LocalServer.reply(200, JSONObject().put("days", answer).put("next", JSONObject.NULL).toString())
    }

    /** `readDays`: a copy goes with its own day in the range, else with the range's first day that uses its key. */
    private fun copyDay(copy: Copy, range: IntRange): Int? =
        if (copy.header.day in range) copy.header.day
        else live.values.filter { it.header.key == copy.header.key && it.header.day in range }
            .minOfOrNull { it.header.day }

    /**
     * `deleteDays`: every block of the days, each day marked at a whole second, and the copies of a key no block uses
     * any more that name one of the days or lost a block.
     */
    @Synchronized private fun delete(json: JSONObject): String {
        val signed = Base64.getDecoder().decode(json.getString("request"))
        val request = Signed.verify(b64(card.sign), "colota/delete/v1", signed, 1)?.let { JSONObject(String(it[0])) }
        if (request == null || request.getLong("until") <= now || request.getLong("until") > now + 3600) {
            refusals += "delete refused"
            return LocalServer.reply(400, "{}", LocalServer.PROBLEM)
        }
        val days = request.getInt("from")..request.getInt("to")
        val gone = live.filterValues { it.header.day in days }
        for (day in days) deletions[day] = now
        live.keys.removeAll(gone.keys)
        replaced += gone.keys
        val lostBlocks = gone.values.map { it.header.key }.toSet()
        copies.entries.removeAll { (key, copy) ->
            (copy.header.day in days || key.first in lostBlocks) && live.values.none { it.header.key == key.first }
        }
        if (++deletes == loseDeleteOf) return LocalServer.reply(503)
        return LocalServer.reply(200, JSONObject().put("deletedAt", now).toString())
    }

    @Synchronized private fun listTrash(): String {
        val entries = trash.map {
            JSONObject().put("id", it.id).put("from", it.from.toString()).put("to", it.to.toString())
                .put("trashedAt", it.trashedAt).put("due", it.due)
        }
        return LocalServer.reply(200, JSONObject().put("trash", JSONArray(entries)).toString())
    }

    @Synchronized private fun endTrash(id: String): String {
        val entry = trash.firstOrNull { it.id == id } ?: return LocalServer.reply(404, "{}", LocalServer.PROBLEM)
        if (!entry.due) return LocalServer.reply(409, "{}", LocalServer.PROBLEM)
        trash.remove(entry)
        return LocalServer.reply(204)
    }

    /** One transaction, as on the server: an upload that throws keeps nothing and answers 500. */
    @Synchronized private fun upload(json: JSONObject): String {
        val sentCopies = json.getJSONArray("keyCopies").let { a -> List(a.length()) { b64(a.getString(it)) } }
        val sentBlocks = json.getJSONArray("blocks").let { a -> List(a.length()) { b64(a.getString(it)) } }
        val upload = ++uploads
        val before = State(copies.toMap(), live.toMap(), replaced.toSet())
        val (copyResults, blockResults) = try {
            sentCopies.map(::storeCopy) to sentBlocks.map(::storeBlock)
        } catch (e: Exception) {
            copies = before.copies.toMutableMap()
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
        val answer = JSONObject().put("keyCopies", results(sentCopies, copyResults))
            .put("blocks", results(sentBlocks, blockResults))
        return LocalServer.reply(200, answer.toString())
    }

    private fun storeCopy(bytes: ByteArray): String {
        val header = KeyCopyHeader.fromJson(firstPart(bytes)) ?: return note("invalid")
        val same = copies[header.key to header.reader]
        val result = when {
            same != null -> if (same.bytes.contentEquals(bytes)) "already_stored" else "conflict"
            copies.values.any { it.header.key == header.key && it.header.day != header.day } -> "conflict"
            else -> "stored".also { copies[header.key to header.reader] = Copy(header, bytes) }
        }
        return note(result)
    }

    private fun storeBlock(bytes: ByteArray): String {
        val hash = ColotaObjects.hash(bytes)
        val header = BlockHeader.fromJson(firstPart(bytes))
            ?.takeIf { it.kind in listOf(BlockHeader.SYNC, BlockHeader.DAY, BlockHeader.SUMMARY) }
            ?: return note("invalid")
        val overlapping = live.filter { (_, it) ->
            it.header.device == header.device && it.header.generation == header.generation &&
                it.header.series == header.series && it.header.day == header.day &&
                it.header.first <= header.last && it.header.last >= header.first
        }
        // A key serves every day of its UTC month.
        fun hasCopy(reader: String) = copies[header.key to reader]?.header?.let {
            MonthKeys.monthOf(it.day) == MonthKeys.monthOf(header.day) && it.generation == header.generation
        } == true
        val result = when {
            hash in live || hash in replaced -> "already_stored"
            deletions[header.day]?.let { it > header.sealed } == true -> "deleted"
            overlapping.values.any { it.header.first < header.first || it.header.last > header.last } ||
                overlapping.keys.sorted() != header.replaces.sorted() -> "overlap"
            !hasCopy(kemReader) || !hasCopy(recoveryReader) -> "missing_key_copy"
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
        val (header, plaintext) = ColotaObjects.openBlock(block, signer) { id ->
            copies[id to kemReader]?.let { ColotaObjects.openKeyCopy(it.bytes, signer, kemSeed)?.second }
        } ?: return null
        // A summary's count and path follow the columns of every block.
        val extra = if (header.kind == BlockHeader.SUMMARY) 2 else 0
        val (points, columns) = BlockPoints.decodeColumns(BlockPoints.unpack(plaintext), extra)
        return points to columns.firstOrNull()
    }

    override fun close() = server.close()

    private fun firstPart(signed: ByteArray) = Signed.unframe(Signed.unframe(signed, 2)!![0], 3)!![0]

    private fun readerId(public: String) = ColotaObjects.readerId(b64(public))

    private fun b64(text: String) = Base64.getDecoder().decode(text)
}
