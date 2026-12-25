package com.Colota.colotaserver.format

import com.Colota.colotaserver.keys.RecoveryWords
import com.Colota.colotaserver.keys.SeedKeys
import com.Colota.colotaserver.live.LiveSharing
import com.Colota.colotaserver.invalidServerFixture
import com.Colota.colotaserver.openStatus
import com.Colota.colotaserver.serverFixture
import com.Colota.data.DatabaseHelper.Companion.BOUNDARY_ACTION_SPLIT
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import java.time.LocalDate
import java.util.Base64
import javax.crypto.AEADBadTagException
import kotlin.random.Random

/** The server's test vectors: what this code writes must be what the server and the browser read. */
class ColotaObjectsTest {

    private val fixture = serverFixture
    private val seedJson = fixture.getJSONObject("seed")
    private val seed = bytes(seedJson, "seed")
    private val blockKey = bytes(seedJson, "block")
    private val blocks = fixture.getJSONArray("blocks").objects()

    @Test
    fun `the recovery words are the seed, and the seed makes the block key and key check`() {
        val words = seedJson.getString("words")
        assertArrayEquals(seed, RecoveryWords.decode(words))
        assertEquals(words, RecoveryWords.encode(seed).joinToString(" "))
        assertArrayEquals(blockKey, SeedKeys.block(seed))
        assertArrayEquals(bytes(seedJson, "keyCheck"), SeedKeys.keyCheck(seed))
    }

    @Test
    fun `points encode exactly, pack to the padded size and blocks seal from their plaintext`() {
        for (block in blocks) {
            val points = pointsOf(block)
            val extra = extraOf(block)
            val encoded = bytes(block, "encoded")
            assertArrayEquals(encoded, BlockPoints.encode(points, extra))
            val (decoded, columns) = BlockPoints.decodeColumns(encoded, extra.size)
            assertEquals(points, decoded)
            assertEquals(extra.map { it.toList() }, columns.map { it.toList() })
            // Deflate output may differ between implementations, its padded size here does not.
            val packed = BlockPoints.pack(encoded)
            assertEquals(bytes(block, "plaintext").size, packed.size)
            assertArrayEquals(encoded, BlockPoints.unpack(packed))

            val sealed = bytes(block, "bytes")
            val header = headerFromBytes(sealed)
            assertEquals(String(Signed.unframe(sealed, 3)!![0]), String(header.toJson()))
            assertEquals(block.getJSONObject("header").getString("kind"), header.kind)
            val iv = Signed.unframe(sealed, 3)!![1]
            assertBytes(block, ColotaObjects.sealBlock(header, bytes(block, "plaintext"), blockKey, iv))
            assertEquals(block.getString("hash"), ColotaObjects.hash(sealed))
        }
    }

    @Test
    fun `a live block is the fixtures' bytes, so the viewer opens what the phone seals under the link's key`() {
        val live = fixture.getJSONObject("live")
        val header = live.getJSONObject("header")
        val points = live.getJSONArray("points").objects().map { json ->
            BlockPoint(
                time = json.getInt("time"), lat = json.getInt("lat"), lon = json.getInt("lon"),
                accuracy = json.getInt("accuracy"), altitude = json.getInt("altitude"), speed = json.getInt("speed"),
                bearing = json.getInt("bearing"), battery = json.getInt("battery"),
                batteryStatus = json.getInt("batteryStatus"), zone = live.getJSONArray("zones").getString(json.getInt("zone")),
                note = null, upload = BlockPoint.UNKNOWN
            )
        }
        assertArrayEquals(bytes(live, "encoded"), BlockPoints.encode(points))
        assertEquals(bytes(live, "plaintext").size, BlockPoints.pack(bytes(live, "encoded")).size)

        val liveHeader = LiveHeader(header.getString("link"), header.getInt("day"), header.getLong("sealed"))
        val sealed = bytes(live, "bytes")
        val (json, iv) = Signed.unframe(sealed, 3)!!
        assertEquals(String(json), String(liveHeader.toJson()))
        assertBytes(live, ColotaObjects.sealLive(liveHeader, bytes(live, "plaintext"), bytes(live, "key"), iv))
        // The browser reads the link the phone writes: the ID as the server's routes take it, the key in base64url.
        val id = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes(live, "id"))
        val url = LiveSharing.url("https://colota.example/", id, bytes(live, "key"))
        assertEquals("https://colota.example/" + live.getString("link"), url)
    }

    @Test
    fun `zones and notes are listed in the order the points first use them`() {
        val point = pointsOf(blocks[0])[0]
        val points = listOf(
            point.copy(zone = "Europe/Lisbon", note = "b"),
            point.copy(zone = "Europe/Berlin", note = "a"),
            point.copy(zone = "Europe/Lisbon", note = "b")
        )
        val encoded = BlockPoints.encode(points)
        val lists = "\u0003\u0002\u000DEurope/Lisbon\u000DEurope/Berlin\u0002\u0001b\u0001a"
        assertEquals(lists, String(encoded.copyOfRange(0, lists.length)))
        assertEquals(points, BlockPoints.decode(encoded))
    }

    @Test
    fun `every broken block of the fixtures fails at its own step, as the browser refuses it`() {
        val cases = invalidServerFixture.getJSONArray("cases").objects()
        for (case in cases) {
            val reason = case.getString("reason")
            val fails = case.getString("fails")
            val plaintext = ColotaObjects.openBlock(bytes(case, "bytes"), blockKey)?.second
            assertEquals(reason, fails == "open", plaintext == null)
            if (plaintext == null) continue
            if (fails == "unpack") {
                assertThrows(reason, IllegalArgumentException::class.java) { BlockPoints.unpack(plaintext) }
                continue
            }
            val encoded = BlockPoints.unpack(plaintext)
            assertThrows(reason, IllegalArgumentException::class.java) { BlockPoints.decode(encoded) }
        }
    }

    @Test
    fun `a number at the 32-bit edge reads as the browser reads it`() {
        fun raw(vararg values: Int) = ByteArray(values.size) { values[it].toByte() }
        // One point in zone "A" whose latitude takes five bytes, then its trip edit list.
        val encoded = raw(1, 1, 1, 0x41, 0, 0, 0xFF, 0xFF, 0xFF, 0xFF, 0x0F) + ByteArray(10)
        val point = BlockPoints.decode(encoded + raw(1, 0, 0xFF, 0xFF, 0xFF, 0xFF, 0x07, 1)).single()
        assertEquals(Int.MIN_VALUE, point.lat)
        assertEquals(TripEdit(Int.MAX_VALUE, BOUNDARY_ACTION_SPLIT), point.edit)
    }

    @Test
    fun `an empty trip edit list reads like none and a leading byte order mark stays, as the browser reads them`() {
        fun raw(vararg values: Int) = ByteArray(values.size) { values[it].toByte() }
        assertEquals(pointsOf(blocks[0]), BlockPoints.decode(bytes(blocks[0], "encoded") + 0))
        val byteOrderMark = raw(1, 1, 4, 0xEF, 0xBB, 0xBF, 0x41, 0) + ByteArray(12)
        assertEquals("\uFEFFA", BlockPoints.decode(byteOrderMark).single().zone)
    }

    @Test
    fun `an unlock answer is the fixtures' bytes, so the browser's own code opens what the phone seals`() {
        val unlock = fixture.getJSONObject("unlock")
        val sealed = bytes(unlock, "sealed")
        val key = Base64.getUrlDecoder().decode(unlock.getString("code").substringAfter("key="))
        assertArrayEquals(bytes(unlock, "key"), key)
        assertArrayEquals(sealed, ColotaObjects.sealUnlock(unlock.getString("id"), key, seed, sealed.copyOf(12)))
    }

    @Test
    fun `a status is the fixtures' bytes, so the browser opens what the phone seals for its own device only`() {
        val status = fixture.getJSONObject("status")
        val fields = status.getJSONObject("fields")
        val plaintext = DeviceStatus(
            fields.getString("model"), fields.getString("android"), fields.getString("app"),
            fields.getBoolean("tracking"), fields.getBoolean("locationOn"), fields.getBoolean("locationAlways"),
            fields.getBoolean("locationPrecise"), fields.getBoolean("batteryOptimized"),
            fields.getInt("unsent"), fields.getLong("unsentSince")
        ).plaintext(fields.getLong("sealed"))
        assertArrayEquals(bytes(status, "plaintext"), plaintext)

        val sealed = bytes(status, "bytes")
        val id = status.getString("id")
        assertArrayEquals(sealed, ColotaObjects.sealStatus(id, plaintext, blockKey, sealed.copyOf(12)))
        assertArrayEquals(plaintext, openStatus(sealed, id, blockKey))
        assertThrows(AEADBadTagException::class.java) { openStatus(sealed, "another-device", blockKey) }
    }

    @Test
    fun `the places list seals to the fixtures' bytes, so the browser reads what the phone stores and back`() {
        val places = fixture.getJSONObject("places")
        val json = String(bytes(places, "plaintext"), Charsets.UTF_8).trimEnd(' ')
        val sealed = bytes(places, "bytes")

        assertArrayEquals(sealed, ColotaObjects.sealPlaces(json, blockKey, sealed.copyOf(12)))
        assertEquals(json, ColotaObjects.openPlaces(sealed, blockKey))
    }

    @Test
    fun `a places list opens only under its own account's key and unchanged`() {
        val sealed = bytes(fixture.getJSONObject("places"), "bytes")

        assertNull(ColotaObjects.openPlaces(sealed, Random(1).nextBytes(32)))
        assertNull(ColotaObjects.openPlaces(sealed.copyOf().also { it[20] = (it[20] + 1).toByte() }, blockKey))
        assertNull(ColotaObjects.openPlaces(sealed.copyOf(12), blockKey))
    }

    @Test
    fun `a places list pads to a power of two and refuses one past 256 KiB, as the server takes no other size`() {
        val list = "{\"places\":[],\"note\":\"${"a".repeat(1100)}\"}"
        assertEquals(12 + 2048 + 16, ColotaObjects.sealPlaces(list, blockKey).size)
        assertEquals(list, ColotaObjects.openPlaces(ColotaObjects.sealPlaces(list, blockKey), blockKey))

        assertThrows(IllegalArgumentException::class.java) {
            ColotaObjects.sealPlaces("\"${"a".repeat(256 * 1024)}\"", blockKey)
        }
    }

    @Test
    fun `the trip edits seal to the fixtures' bytes and read as the browser reads them, apart from the places`() {
        val tripEdits = fixture.getJSONObject("tripEdits")
        val json = String(bytes(tripEdits, "plaintext"), Charsets.UTF_8).trimEnd(' ')
        val sealed = bytes(tripEdits, "bytes")

        assertArrayEquals(sealed, ColotaObjects.sealTripEdits(json, blockKey, sealed.copyOf(12)))
        assertEquals(json, ColotaObjects.openTripEdits(sealed, blockKey))
        assertNull(ColotaObjects.openPlaces(sealed, blockKey))
        val entries = tripEdits.getJSONObject("fields").getJSONArray("edits")
        val expected = (0 until entries.length()).map { i ->
            val entry = entries.getJSONObject(i)
            ListEdit(entry.getLong("before"), entry.getLong("after"), entry.getInt("action"), entry.getLong("at"))
        }
        assertEquals(expected, TripEditList.of(json)!!.edits)
    }

    @Test
    fun `the trash entries seal to the fixtures' bytes and open under their own ID only, as the browser reads them`() {
        val entries = fixture.getJSONArray("trash").objects()
        for (entry in entries) {
            val id = entry.getString("id")
            val json = String(bytes(entry, "plaintext"), Charsets.UTF_8).trimEnd(' ')
            val sealed = bytes(entry, "bytes")
            assertArrayEquals(sealed, ColotaObjects.sealTrash(id, json, blockKey, sealed.copyOf(12)))
            assertEquals(json, ColotaObjects.openTrash(id, sealed, blockKey))
            assertNull(ColotaObjects.openTrash(entries.first { it !== entry }.getString("id"), sealed, blockKey))
        }
        val (point, days) = entries.map { TrashContent.of(it.getJSONObject("fields").toString()) }
        assertEquals(listOf(1_796_025_660L..1_796_025_660L), (point as TrashContent.Times).ranges)
        val date = LocalDate.of(2026, 11, 30)
        assertEquals(date to date, (days as TrashContent.Days).let { it.from to it.to })
    }

    @Test
    fun `a block opens to its points only with the account's block key and unchanged`() {
        for (block in blocks) {
            val (header, plaintext) = ColotaObjects.openBlock(bytes(block, "bytes"), blockKey)!!
            assertEquals(block.getJSONObject("header").getString("series"), header.series)
            val (points) = BlockPoints.decodeColumns(BlockPoints.unpack(plaintext), extraOf(block).size)
            assertEquals(pointsOf(block), points)

            val changed = bytes(block, "bytes").also { it[it.size - 100] = (it[it.size - 100].toInt() xor 1).toByte() }
            assertNull(ColotaObjects.openBlock(changed, blockKey))
            assertNull(ColotaObjects.openBlock(bytes(block, "bytes"), SeedKeys.block(Random(1).nextBytes(32))))
        }
    }

    @Test
    fun `a header the server could read another way is refused, so phone and server never disagree on a block`() {
        val json = String(headerFromBytes(bytes(blocks[0], "bytes")).toJson())
        for (other in listOf(json.replace(",", ", "), json.replace("\"v\":2", "\"v\":2.0"), "$json ")) {
            assertNull(BlockHeader.fromJson(other.toByteArray()))
        }
    }

    @Test
    fun `points no reader takes are refused before they are sealed`() {
        assertThrows(IllegalArgumentException::class.java) { BlockPoints.pack(Random(1).nextBytes(2 * 1024 * 1024)) }
        // These deflate to a few KiB, but every reader stops inflating at 8 MiB.
        assertThrows(IllegalArgumentException::class.java) { BlockPoints.pack(ByteArray(8 * 1024 * 1024 + 1)) }
    }

    @Test
    fun `a plaintext past 1 MiB is refused, though its size is a power of two`() {
        // An empty stored deflate block, so only the size is wrong.
        val empty = byteArrayOf(0, 0, 0, 5, 1, 0, 0, 0xFF.toByte(), 0xFF.toByte())
        assertEquals(0, BlockPoints.unpack(empty.copyOf(1024 * 1024)).size)
        assertThrows(IllegalArgumentException::class.java) { BlockPoints.unpack(empty.copyOf(2 * 1024 * 1024)) }
    }

    private fun assertBytes(item: JSONObject, actual: ByteArray) =
        assertEquals(item.getString("bytes"), Base64.getEncoder().encodeToString(actual))

    private fun b64(text: String): ByteArray = Base64.getDecoder().decode(text)
    private fun bytes(item: JSONObject, field: String) = b64(item.getString(field))
    private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }
    private fun headerFromBytes(block: ByteArray) = BlockHeader.fromJson(Signed.unframe(block, 3)!![0])!!

    /** A summary's count and path columns, nothing for any other block. */
    private fun extraOf(block: JSONObject): List<IntArray> {
        if (block.getJSONObject("header").getString("kind") != BlockHeader.SUMMARY) return emptyList()
        val points = block.getJSONArray("points").objects()
        return listOf("count", "path").map { column -> points.map { it.getInt(column) }.toIntArray() }
    }

    private fun pointsOf(block: JSONObject) = block.getJSONArray("points").objects().mapIndexed { i, json ->
        val edit = block.getJSONArray("edits").objects().singleOrNull { it.getInt("index") == i }
        BlockPoint(
            time = json.getInt("time"), lat = json.getInt("lat"), lon = json.getInt("lon"),
            accuracy = json.getInt("accuracy"), altitude = json.getInt("altitude"), speed = json.getInt("speed"),
            bearing = json.getInt("bearing"), battery = json.getInt("battery"),
            batteryStatus = json.getInt("batteryStatus"),
            zone = block.getJSONArray("zones").getString(json.getInt("zone")),
            note = json.getInt("note").takeIf { it > 0 }?.let { block.getJSONArray("notes").getString(it - 1) },
            upload = json.getInt("upload"),
            edit = edit?.let { TripEdit(gap = it.getInt("gap"), action = it.getInt("action")) }
        )
    }
}
