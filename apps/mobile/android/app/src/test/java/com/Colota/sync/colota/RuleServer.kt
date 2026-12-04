package com.Colota.sync.colota

import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64

/**
 * `POST /v1/account`, which takes any card, and `POST /v1/batches` with the rules of `storeBlock` and `storeKeyCopy`
 * in `apps/server/src/blocks.ts` that a phone can break by itself, copied by hand. It opens every block with the
 * phone's `kem` copies, so it notices a replace that would drop a point the server held.
 */
internal class RuleServer(private val card: Card, private val kemSeed: ByteArray) : AutoCloseable {

    class Stored(val header: BlockHeader, val points: List<BlockPoint>)

    class Copy(val header: KeyCopyHeader, val bytes: ByteArray)

    class State(val copies: Map<Pair<String, String>, Copy>, val live: Map<String, Stored>, val replaced: Set<String>)

    private val kemReader = readerId(card.kem)
    private val recoveryReader = readerId(card.recovery)
    private val signer = b64(card.sign)

    private var copies = mutableMapOf<Pair<String, String>, Copy>()
    private var live = mutableMapOf<String, Stored>()
    private var replaced = mutableSetOf<String>()
    private var uploads = 0
    private val refusals = mutableListOf<String>()
    private val lost = mutableListOf<String>()
    private val stored = mutableListOf<Pair<String, Int>>()

    /** The upload, counted from 1 after [restore], that is stored but answered 503, as when its answer is lost. */
    @Volatile var loseAnswerOf = 0

    private val server = LocalServer { path, body ->
        if (path == "/v1/account") LocalServer.reply(201, "{}") else upload(JSONObject(String(body)))
    }
    val api = server.api

    @Synchronized fun state() = State(copies.toMap(), live.toMap(), replaced.toSet())

    @Synchronized fun restore(state: State) {
        copies = state.copies.toMutableMap()
        live = state.live.toMutableMap()
        replaced = state.replaced.toMutableSet()
        uploads = 0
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

    /** The points the server holds for [day], from every block not replaced. */
    @Synchronized fun points(day: Int) = live.values.filter { it.header.day == day }.flatMap { it.points }

    @Synchronized fun blocks(day: Int) = live.values.filter { it.header.day == day }.map { it.header }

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
        val header = BlockHeader.fromJson(firstPart(bytes)) ?: return note("invalid")
        val overlapping = live.filter { (_, it) ->
            it.header.device == header.device && it.header.generation == header.generation &&
                it.header.series == header.series && it.header.day == header.day &&
                it.header.first <= header.last && it.header.last >= header.first
        }
        fun hasCopy(reader: String) = copies[header.key to reader]?.header
            ?.let { it.day == header.day && it.generation == header.generation } == true
        val result = when {
            hash in live || hash in replaced -> "already_stored"
            overlapping.values.any { it.header.first < header.first || it.header.last > header.last } ||
                overlapping.keys.sorted() != header.replaces.sorted() -> "overlap"
            !hasCopy(kemReader) || !hasCopy(recoveryReader) -> "missing_key_copy"
            else -> {
                val points = open(bytes) ?: return note("invalid")
                val kept = points.map { it.upload to it.time }.toSet()
                for ((old, block) in overlapping) {
                    if (!block.points.all { (it.upload to it.time) in kept }) lost += "$hash dropped a point of $old"
                    live.remove(old)
                    replaced += old
                }
                live[hash] = Stored(header, points)
                stored += header.kind to overlapping.size
                "stored"
            }
        }
        return note(result)
    }

    private fun note(result: String) = result.also {
        if (it != "stored" && it != "already_stored") refusals += it
    }

    private fun open(block: ByteArray): List<BlockPoint>? {
        val (_, plaintext) = ColotaObjects.openBlock(block, signer) { id ->
            copies[id to kemReader]?.let { ColotaObjects.openKeyCopy(it.bytes, signer, kemSeed)?.second }
        } ?: return null
        return BlockPoints.decode(BlockPoints.unpack(plaintext))
    }

    override fun close() = server.close()

    private fun firstPart(signed: ByteArray) = Signed.unframe(Signed.unframe(signed, 2)!![0], 3)!![0]

    private fun readerId(public: String) = ColotaObjects.readerId(b64(public))

    private fun b64(text: String) = Base64.getDecoder().decode(text)
}
