package com.Colota.sync.colota

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer
import java.util.Base64
import kotlin.random.Random

/** The server's test vectors: what this code writes must be what the server and the browser read. */
class ColotaObjectsTest {

    private val fixture = JSONObject(
        generateSequence(File(System.getProperty("user.dir")).absoluteFile) { it.parentFile }
            .map { File(it, "fixtures/server/v1.json") }
            .first { it.isFile }
            .readText()
    )
    private val keys = fixture.getJSONObject("keys")
    private val rootSeed = bytes(keys.getJSONObject("root"), "seed")
    private val phones = keys.getJSONArray("phones").objects()
    private val firstSign = bytes(phones[0].getJSONObject("sign"), "seed")
    private val secondSign = bytes(phones[1].getJSONObject("sign"), "seed")
    private val cards = fixture.getJSONArray("cards").objects().map { cardOf(it.getJSONObject("header")) }
    private val signer = b64(cards[0].sign)
    private val blocks = fixture.getJSONArray("blocks").objects()
    private val keyCopies = fixture.getJSONArray("keyCopies").objects()
    private val dayKeys = keys.getJSONArray("days").objects().associate { it.getString("id") to bytes(it, "key") }
    private val privateKeys = (phones.map { it.getJSONObject("kem") } + keys.getJSONObject("recovery"))
        .associate { it.getString("public") to bytes(it, "private") }

    @Test
    fun `cards, adoptions and requests are built byte for byte`() {
        for ((i, card) in cards.withIndex()) {
            assertBytes(fixture.getJSONArray("cards").getJSONObject(i), card.signed(rootSeed))
        }
        val adoption = fixture.getJSONArray("adoptions").getJSONObject(0)
        val adopted = adoption.getJSONObject("header")
        assertBytes(
            adoption,
            ColotaObjects.adoption(cards[1], adopted.getInt("day"), adopted.getJSONArray("blocks").strings(), secondSign)
        )
        val read = fixture.getJSONObject("readRequest")
        val readHeader = read.getJSONObject("header")
        assertBytes(
            read,
            ColotaObjects.readRequest(
                readHeader.getString("account"), readHeader.getString("device"), readHeader.getLong("until"), rootSeed
            )
        )
        val delete = fixture.getJSONObject("deleteRequest")
        val deleteHeader = delete.getJSONObject("header")
        assertBytes(
            delete,
            ColotaObjects.deleteRequest(
                cards[1], deleteHeader.getInt("from"), deleteHeader.getInt("to"), deleteHeader.getLong("until"), secondSign
            )
        )
    }

    @Test
    fun `the recovery words make the account's root and recovery keys`() {
        val words = keys.getString("words")
        val entropy = RecoveryWords.decode(words)!!
        assertEquals(words, RecoveryWords.encode(entropy).joinToString(" "))
        assertArrayEquals(rootSeed, RecoveryWords.rootSeed(entropy))
        assertArrayEquals(bytes(keys.getJSONObject("recovery"), "private"), RecoveryWords.recoveryPrivate(entropy))
    }

    @Test
    fun `points encode exactly, pack to the padded size and blocks seal from their plaintext`() {
        for (block in blocks) {
            val points = pointsOf(block)
            val encoded = bytes(block, "encoded")
            assertArrayEquals(encoded, BlockPoints.encode(points))
            assertEquals(points, BlockPoints.decode(encoded))
            // Deflate output may differ between implementations, its padded size here does not.
            val packed = BlockPoints.pack(encoded)
            assertEquals(bytes(block, "plaintext").size, packed.size)
            assertArrayEquals(encoded, BlockPoints.unpack(packed))

            val signed = bytes(block, "bytes")
            val iv = Signed.unframe(Signed.unframe(signed, 2)!![0], 3)!![1]
            val header = headerFromBytes(signed)
            assertBytes(block, ColotaObjects.sealBlock(header, bytes(block, "plaintext"), dayKeys.getValue(header.key), firstSign, iv))
        }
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
    fun `key copies seal from the ephemeral key material and open only with their reader's private key`() {
        for (copy in keyCopies) {
            val header = KeyCopyHeader.fromJson(Signed.unframe(Signed.unframe(bytes(copy, "bytes"), 2)!![0], 3)!![0])!!
            val dayKey = dayKeys.getValue(header.key)
            val ephemeral = ColotaObjects.ephemeralFrom(bytes(copy, "ikmE"))
            assertBytes(copy, ColotaObjects.sealKeyCopy(header, dayKey, firstSign, ephemeral))

            val (opened, key) = ColotaObjects.openKeyCopy(bytes(copy, "bytes"), signer, privateKeys.getValue(header.reader))!!
            assertEquals(header, opened)
            assertArrayEquals(dayKey, key)
            val otherReader = privateKeys.filterKeys { it != header.reader }.values.first()
            assertNull(ColotaObjects.openKeyCopy(bytes(copy, "bytes"), signer, otherReader))
        }
    }

    @Test
    fun `a block opens to its points only with its signer and its day key`() {
        for (block in blocks) {
            val (header, plaintext) = ColotaObjects.openBlock(bytes(block, "bytes"), signer, dayKeys::get)!!
            assertEquals(block.getJSONObject("header").getString("key"), header.key)
            assertEquals(pointsOf(block), BlockPoints.decode(BlockPoints.unpack(plaintext)))

            val changed = bytes(block, "bytes").also { it[it.size - 100] = (it[it.size - 100].toInt() xor 1).toByte() }
            assertNull(ColotaObjects.openBlock(changed, signer, dayKeys::get))
            assertNull(ColotaObjects.openBlock(bytes(block, "bytes"), b64(cards[1].sign), dayKeys::get))
            assertNull(ColotaObjects.openBlock(bytes(block, "bytes"), signer) { ByteArray(32) })
        }
    }

    @Test
    fun `a hostile or broken block is refused without exhausting the heap`() {
        val encoded = bytes(blocks[0], "encoded")
        val hugeZoneList = byteArrayOf(1, 0xFF.toByte(), 0xFF.toByte(), 0xFF.toByte(), 0xFF.toByte(), 0x07)
        val hugePointCount = byteArrayOf(0xFF.toByte(), 0xFF.toByte(), 0xFF.toByte(), 0xFF.toByte(), 0x07, 0, 0)
        for (broken in listOf(hugeZoneList, hugePointCount, encoded + 0, encoded.copyOf(encoded.size - 1))) {
            assertThrows(IllegalArgumentException::class.java) { BlockPoints.decode(broken) }
        }
        val plaintext = bytes(blocks[0], "plaintext")
        val dirtyPadding = plaintext.copyOf().also { it[it.size - 1] = 1 }
        val size = ByteBuffer.wrap(plaintext).int
        val cutStream = plaintext.copyOf().also {
            ByteBuffer.wrap(it).putInt(size - 10)
            it.fill(0, 4 + size - 10, 4 + size)
        }
        for (broken in listOf(dirtyPadding, cutStream, plaintext.copyOf(64), plaintext.copyOf(3))) {
            assertThrows(IllegalArgumentException::class.java) { BlockPoints.unpack(broken) }
        }
        assertThrows(IllegalArgumentException::class.java) { BlockPoints.pack(Random(1).nextBytes(2 * 1024 * 1024)) }
    }

    private fun assertBytes(item: JSONObject, actual: ByteArray) =
        assertEquals(item.getString("bytes"), Base64.getEncoder().encodeToString(actual))

    private fun b64(text: String): ByteArray = Base64.getDecoder().decode(text)
    private fun bytes(item: JSONObject, field: String) = b64(item.getString(field))
    private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }
    private fun JSONArray.strings() = (0 until length()).map { getString(it) }
    private fun headerFromBytes(signed: ByteArray) =
        BlockHeader.fromJson(Signed.unframe(Signed.unframe(signed, 2)!![0], 3)!![0])!!

    private fun cardOf(json: JSONObject) = Card(
        json.getString("account"), json.getString("device"), json.getInt("generation"), json.getString("root"),
        json.getString("recovery"), json.getString("kem"), json.getString("sign")
    )

    private fun pointsOf(block: JSONObject) = block.getJSONArray("points").objects().map { json ->
        BlockPoint(
            time = json.getInt("time"), lat = json.getInt("lat"), lon = json.getInt("lon"),
            accuracy = json.getInt("accuracy"), altitude = json.getInt("altitude"), speed = json.getInt("speed"),
            bearing = json.getInt("bearing"), battery = json.getInt("battery"),
            batteryStatus = json.getInt("batteryStatus"),
            zone = block.getJSONArray("zones").getString(json.getInt("zone")),
            note = json.getInt("note").takeIf { it > 0 }?.let { block.getJSONArray("notes").getString(it - 1) },
            upload = json.getInt("upload")
        )
    }
}
