package com.Colota.sync.colota

import org.bouncycastle.crypto.hpke.HPKE
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Base64
import kotlin.random.Random

/** The server's test vectors: what this code writes must be what the server and the browser read. */
class ColotaObjectsTest {

    private val fixture = serverFixture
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
    private val readers = phones.map { it.getJSONObject("kem") } + keys.getJSONObject("recovery")
    private val privateKeys = readers.associate { it.getString("reader") to bytes(it, "seed") }
    private val publicKeys = readers.associate { it.getString("reader") to bytes(it, "public") }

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
    fun `a restoring phone reads the server's cards and adoptions back only from the keys that signed them`() {
        val root = b64(cards[0].root)
        for ((i, card) in cards.withIndex()) {
            val stored = bytes(fixture.getJSONArray("cards").getJSONObject(i), "bytes")
            assertEquals(card, Card.verify(stored, root))
            assertNull(Card.verify(stored, b64(cards[0].sign)))
        }
        val adoption = fixture.getJSONArray("adoptions").getJSONObject(0)
        val stored = bytes(adoption, "bytes")
        val day = adoption.getJSONObject("header").getInt("day")
        val listed = adoption.getJSONObject("header").getJSONArray("blocks").strings()
        assertEquals(listed, ColotaObjects.adoptedBlocks(stored, cards[1], day))
        assertNull(ColotaObjects.adoptedBlocks(stored, cards[1], day + 1))
        assertNull(ColotaObjects.adoptedBlocks(stored, cards[0], day))
        assertNull(ColotaObjects.adoptedBlocks(stored, cards[1].copy(generation = 3), day))
    }

    @Test
    fun `signatures move to Ed25519 plus ML-DSA-65 before NIST deprecates Ed25519 in 2030`() {
        assertTrue(
            "NIST IR 8547 deprecates Ed25519 in 2030. Move every signed object of apps/server/FORMATS.md to " +
                "Ed25519 plus ML-DSA-65 under new labels and let the old root key sign the new one while it still holds.",
            LocalDate.now(ZoneOffset.UTC) < LocalDate.of(2028, 1, 1)
        )
    }

    @Test
    fun `the recovery words make the account's root and recovery keys`() {
        val words = keys.getString("words")
        val entropy = RecoveryWords.decode(words)!!
        assertEquals(words, RecoveryWords.encode(entropy).joinToString(" "))
        assertArrayEquals(rootSeed, RecoveryWords.rootSeed(entropy))
        assertArrayEquals(bytes(keys.getJSONObject("recovery"), "seed"), RecoveryWords.recoverySeed(entropy))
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
    fun `an X-Wing seed gives the same public key and reader name as the server's fixtures`() {
        for (reader in readers) {
            val public = ColotaObjects.readerPublic(bytes(reader, "seed"))
            assertArrayEquals(bytes(reader, "public"), public)
            assertEquals(reader.getString("reader"), ColotaObjects.readerId(public))
        }
    }

    @Test
    fun `key copies seal from the encapsulation seed and open only with their reader's private key`() {
        for (copy in keyCopies) {
            val header = KeyCopyHeader.fromJson(Signed.unframe(Signed.unframe(bytes(copy, "bytes"), 2)!![0], 3)!![0])!!
            val dayKey = dayKeys.getValue(header.key)
            val public = publicKeys.getValue(header.reader)
            assertBytes(copy, ColotaObjects.sealKeyCopy(header, public, dayKey, firstSign, bytes(copy, "eseed")))

            val (opened, key) = ColotaObjects.openKeyCopy(bytes(copy, "bytes"), signer, privateKeys.getValue(header.reader))!!
            assertEquals(header, opened)
            assertArrayEquals(dayKey, key)
            val otherSeed = privateKeys.filterKeys { it != header.reader }.values.first()
            assertNull(ColotaObjects.openKeyCopy(bytes(copy, "bytes"), signer, otherSeed))

            val fresh = ColotaObjects.sealKeyCopy(header, public, dayKey, firstSign)
            assertArrayEquals(dayKey, ColotaObjects.openKeyCopy(fresh, signer, privateKeys.getValue(header.reader))!!.second)
            val (json, encapsulated, sealed) = Signed.verify(signer, "colota/key-copy/v1", bytes(copy, "bytes"), 3)!!
            // The last 32 bytes are the X25519 half; all zeros is a low-order point.
            val broken = listOf(
                encapsulated.copyOf(encapsulated.size - 1),
                encapsulated.copyOf(encapsulated.size + 1),
                encapsulated.copyOf().also { it.fill(0, it.size - 32) }
            )
            for (bad in broken) {
                val signed = Signed.sign("colota/key-copy/v1", listOf(json, bad, sealed), firstSign)
                assertNull(ColotaObjects.openKeyCopy(signed, signer, privateKeys.getValue(header.reader)))
            }

            // A copy sealed to a key its header doesn't name could be opened by nobody the server expects.
            val otherReader = privateKeys.keys.first { it != header.reader }
            assertThrows(IllegalArgumentException::class.java) {
                ColotaObjects.sealKeyCopy(header, publicKeys.getValue(otherReader), dayKey, firstSign)
            }
            val misnamed = header.copy(reader = otherReader).toJson()
            val hpke = HPKE(HPKE.mode_base, HPKE.kem_X_WING, HPKE.kdf_HKDF_SHA256, HPKE.aead_AES_GCM256)
            val info = "colota/key-copy/v1".toByteArray() + MessageDigest.getInstance("SHA-256").digest(misnamed)
            val context = hpke.setupBaseS(hpke.deserializePublicKey(public), info)
            val forged = Signed.sign(
                "colota/key-copy/v1", listOf(misnamed, context.encapsulation, context.seal(ByteArray(0), dayKey)), firstSign
            )
            assertNull(ColotaObjects.openKeyCopy(forged, signer, privateKeys.getValue(header.reader)))
        }
    }

    @Test
    fun `an unlock answer is the fixtures' bytes, so the browser's own code opens what the phone seals`() {
        val unlock = fixture.getJSONObject("unlock")
        val browserKey = bytes(unlock.getJSONObject("browser"), "public")
        val recoverySeed = bytes(keys.getJSONObject("recovery"), "seed")
        assertArrayEquals(
            bytes(unlock, "sealed"),
            ColotaObjects.sealUnlock(unlock.getString("id"), browserKey, recoverySeed, bytes(unlock, "eseed"))
        )
    }

    @Test
    fun `a block opens to its points only with its signer and its day key`() {
        for (block in blocks) {
            val (header, plaintext) = ColotaObjects.openBlock(bytes(block, "bytes"), signer, dayKeys::get)!!
            assertEquals(block.getJSONObject("header").getString("key"), header.key)
            val (points) = BlockPoints.decodeColumns(BlockPoints.unpack(plaintext), extraOf(block).size)
            assertEquals(pointsOf(block), points)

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

    /** A summary's count and path columns, nothing for any other block. */
    private fun extraOf(block: JSONObject): List<IntArray> {
        if (block.getJSONObject("header").getString("kind") != BlockHeader.SUMMARY) return emptyList()
        val points = block.getJSONArray("points").objects()
        return listOf("count", "path").map { column -> points.map { it.getInt(column) }.toIntArray() }
    }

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
