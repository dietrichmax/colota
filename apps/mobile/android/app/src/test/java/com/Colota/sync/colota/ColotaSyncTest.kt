package com.Colota.sync.colota

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.Colota.data.DatabaseHelper
import com.Colota.importer.ImportRow
import com.Colota.sync.colota.BlockHeader.Companion.DAY
import com.Colota.sync.colota.BlockPoint.Companion.UNKNOWN
import org.bouncycastle.crypto.params.X25519PrivateKeyParameters
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.Base64
import java.util.TimeZone
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import kotlin.random.Random

/** Software AES keys stand in for the Keystore, which Robolectric doesn't have. */
@RunWith(RobolectricTestRunner::class)
class ColotaSyncTest {

    private class FakeKeystore : ColotaKeys.Keystore {
        val keys = mutableMapOf<String, SecretKey>()

        override fun key(alias: String) = keys[alias]

        override fun create(alias: String, needsUnlock: Boolean): SecretKey =
            KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }

        override fun delete(alias: String) {
            keys.remove(alias)
        }
    }

    private val day = 20787
    private val noon = day * 86_400L + 43_200
    private val phoneZone = TimeZone.getDefault()
    private val keystore = FakeKeystore()
    private val colotaKeys = ColotaKeys(
        ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("colota_sync_test", Context.MODE_PRIVATE),
        keystore
    )
    private lateinit var db: DatabaseHelper
    private lateinit var sync: ColotaSync

    @Before
    fun setUp() {
        resetSingleton()
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/Berlin"))
        db = DatabaseHelper.getInstance(ApplicationProvider.getApplicationContext())
        colotaKeys.savePhone(PhoneKeys(kemPrivate, signSeed))
        sync = ColotaSync(db, colotaKeys)
        sync.start(card)
    }

    @After
    fun tearDown() {
        db.close()
        resetSingleton()
        TimeZone.setDefault(phoneZone)
    }

    @Test
    fun `new points are sealed into one pending block whose key both readers can open`() {
        save(100, lat = 48.12345678, speed = 1.236, bearing = 359.96, accuracy = 4.5, battery = 80, batteryStatus = 2)
        save(50, lat = 48.1, speed = null, bearing = null, accuracy = null, battery = -1, batteryStatus = 0)

        assertEquals(1, sync.seal(noon))

        val block = pendingBlocks().single()
        val points = open(block)
        assertEquals(listOf(50 to 2, 100 to 1), points.map { it.time to it.upload })
        assertEquals(
            BlockPoint(100, 481_234_568, 115_000_000, 5, 520, 124, 3600, 80, 2, "Europe/Berlin", null, 1),
            points[1]
        )
        val unknowns = points[0]
        assertEquals(
            listOf(UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN),
            listOf(unknowns.accuracy, unknowns.speed, unknowns.bearing, unknowns.battery, unknowns.batteryStatus)
        )
        assertEquals(setOf(card.kem, card.recovery), keyCopies().map { it.first }.toSet())
    }

    @Test
    fun `an infinite speed is sealed as unknown, not as the largest number`() {
        save(100, speed = Double.POSITIVE_INFINITY)
        sync.seal(noon)
        assertEquals(UNKNOWN, open(pendingBlocks().single()).single().speed)
    }

    @Test
    fun `zones a browser can't read become an IANA name, so every reader finds the point's local day`() {
        assertEquals("Asia/Calcutta", ColotaSync.ianaZone("Asia/Calcutta"))
        assertEquals("Etc/GMT-5", ColotaSync.ianaZone("GMT+05:00"))
        assertEquals("Etc/GMT+3", ColotaSync.ianaZone("GMT-03:00"))
        assertEquals("UTC", ColotaSync.ianaZone("GMT+05:30"))
        assertEquals("UTC", ColotaSync.ianaZone("not a zone"))
        assertEquals("UTC", ColotaSync.ianaZone(null))
    }

    @Test
    fun `nothing more is sealed until the server holds the block, then only the points after it`() {
        save(100)
        sync.seal(noon)
        save(200)
        save(300)
        assertEquals(0, sync.seal(noon))

        storeAll()
        assertEquals(1, sync.seal(noon))
        val next = pendingBlocks().single()
        assertEquals(listOf(2, 3), open(next).map { it.upload })
        assertEquals(1, keyCopies().map { it.second }.distinct().size)
    }

    @Test
    fun `a day that fails to seal keeps no block and no key and stays dirty, and the other days still go on`() {
        val id = save(100)
        val letters = Random(7)
        val tooLarge = String(CharArray(1_900_000) { 'a' + letters.nextInt(26) })
        db.writableDatabase.execSQL("UPDATE locations SET note = ? WHERE id = ?", arrayOf<Any>(tooLarge, id))
        save(100 - 86_400L)

        assertEquals(1, sync.seal(noon))
        assertEquals(1, count("SELECT COUNT(*) FROM colota_blocks"))
        assertEquals(2, count("SELECT COUNT(*) FROM colota_key_copies"))
        assertEquals(1, count("SELECT dirty FROM colota_days WHERE day = $day AND key_id IS NULL"))

        db.writableDatabase.execSQL("UPDATE locations SET note = NULL WHERE id = ?", arrayOf(id))
        storeAll()
        assertEquals(1, sync.seal(noon))
        assertEquals(listOf(1), open(pendingBlocks().single()).map { it.upload })
    }

    @Test
    fun `a database restored from another phone seals nothing, since its blocks would carry the wrong card`() {
        save(100)
        colotaKeys.savePhone(PhoneKeys(Random(9).nextBytes(32), Random(10).nextBytes(32)))
        assertEquals(0, sync.seal(noon))
        assertEquals(0, count("SELECT COUNT(*) FROM colota_blocks"))
    }

    @Test
    fun `an over day gets one day block under a new key that replaces its sync blocks`() {
        save(100)
        sync.seal(noon)
        storeAll()
        save(200)
        sync.seal(noon)
        storeAll()
        val syncKey = keyCopies().single { it.first == card.kem }.second

        assertEquals(1, sync.seal((day + 1) * 86_400L + 3_600))

        val block = pendingBlocks().single()
        val (header, _) = ColotaObjects.openBlock(block, b64(card.sign)) { dayKey(it) }!!
        assertEquals(DAY, header.kind)
        assertEquals(2, header.replaces.size)
        assertNotEquals(syncKey, header.key)
        assertEquals(listOf(1, 2), open(block).map { it.upload })
    }

    @Test
    fun `a day without new points still gets its day block once it is over`() {
        save(100)
        sync.seal(noon)
        storeAll()
        assertEquals(0, sync.seal(noon))

        assertEquals(1, sync.seal((day + 1) * 86_400L + 3_600))
        val (header, _) = ColotaObjects.openBlock(pendingBlocks().single(), b64(card.sign)) { dayKey(it) }!!
        assertEquals(DAY, header.kind)
    }

    @Test
    fun `a pass leaves no day to plan again, so the next one doesn't read every day's points`() {
        save(100 - 86_400L)
        save(100)
        sync.seal(noon)

        assertEquals(0, count("SELECT COUNT(*) FROM colota_days WHERE dirty = 1 OR (over = 0 AND day < $day)"))
        assertEquals(2, count("SELECT seen_id FROM colota_state"))
    }

    @Test
    fun `a point that arrives after the day block makes a new day block, so it is never left out`() {
        save(100)
        val later = (day + 1) * 86_400L + 3_600
        sync.seal(later)
        storeAll()
        assertEquals(0, sync.seal(later))

        save(200)
        assertEquals(1, sync.seal(later))
        val block = pendingBlocks().single()
        val (header, _) = ColotaObjects.openBlock(block, b64(card.sign)) { dayKey(it) }!!
        assertEquals(DAY to 1, header.kind to header.replaces.size)
        assertEquals(listOf(1, 2), open(block).map { it.upload })
    }

    @Test
    fun `history is sealed newest day first and stops while enough waits to be sent`() {
        for (past in listOf(3, 2, 1)) save(100 - past * 86_400L)
        save(100)
        val oneBlockAtATime = ColotaSync(db, colotaKeys, maxPendingBytes = 1)

        assertEquals(1, oneBlockAtATime.seal(noon))
        assertEquals(day, ColotaObjects.openBlock(pendingBlocks().single(), b64(card.sign)) { dayKey(it) }!!.first.day)
        assertEquals(0, oneBlockAtATime.seal(noon))

        storeAll()
        assertEquals(3, sync.seal(noon))
    }

    @Test
    fun `upload numbers count from each day's first point, so the server can't tell how many points the phone holds`() {
        save(100 - 86_400L)
        save(100)
        save(200 - 86_400L)
        save(200)
        sync.seal(noon)
        storeAll()
        save(300 - 86_400L)
        save(300)
        sync.seal(noon)

        val today = pendingBlocks().map { open(it) }.single { block -> block.all { it.time >= 300 } }
        assertEquals(listOf(5), today.map { it.upload })
        assertEquals(1, count("SELECT first FROM colota_blocks WHERE day = $day AND state = 1"))
    }

    @Test
    fun `points imported later for a day are sealed after its blocks, even with earlier times`() {
        save(500)
        sync.seal(noon)
        storeAll()
        db.bulkInsertImportedLocations(listOf(ImportRow(day * 86_400L + 100, 48.0, 11.5, 5, 520, 1, 90.0, 50)))

        assertEquals(1, sync.seal(noon))
        assertEquals(listOf(100 to 2), open(pendingBlocks().single()).map { it.time to it.upload })
    }

    @Test
    fun `days the server refuses are not sealed`() {
        save(946_684_799L - day * 86_400L)
        save(2 * 86_400L + 100)
        assertEquals(0, sync.seal(noon))
    }

    @Test
    fun `a sync state can't be started twice, so a second pairing can't mix two cards`() {
        assertThrows(android.database.SQLException::class.java) { sync.start(card) }
    }

    private val signSeed = Random(1).nextBytes(32)
    private val kemPrivate = Random(2).nextBytes(32)
    private val recoveryPrivate = Random(3).nextBytes(32)
    private val card = Card(
        account = base64(Random(4).nextBytes(16)), device = base64(Random(5).nextBytes(16)), generation = 1,
        root = base64(Random(6).nextBytes(32)), recovery = x25519Public(recoveryPrivate),
        kem = PhoneKeys(kemPrivate, signSeed).kemPublic(), sign = PhoneKeys(kemPrivate, signSeed).signPublic()
    )

    /** Saves a point [offset] seconds after the start of [day]. */
    private fun save(
        offset: Long,
        lat: Double = 48.0,
        speed: Double? = 1.0,
        bearing: Double? = 90.0,
        accuracy: Double? = 5.0,
        battery: Int? = 50,
        batteryStatus: Int? = 1
    ) = db.saveLocation(
        latitude = lat, longitude = 11.5, accuracy = accuracy, altitude = 520, speed = speed, bearing = bearing,
        battery = battery, battery_status = batteryStatus, timestamp = day * 86_400L + offset
    )

    /** What the upload pass does once the server holds a block. */
    private fun storeAll() = db.writableDatabase.run {
        execSQL("UPDATE colota_blocks SET state = 1")
        execSQL("UPDATE colota_days SET dirty = 1")
    }

    private fun pendingBlocks(): List<ByteArray> =
        db.readableDatabase.rawQuery("SELECT bytes FROM colota_blocks WHERE state = 0", null).use {
            buildList { while (it.moveToNext()) add(it.getBlob(0)) }
        }

    /** (reader, key ID) of every key copy. */
    private fun keyCopies(): List<Pair<String, String>> =
        db.readableDatabase.rawQuery("SELECT reader, key_id FROM colota_key_copies", null).use {
            buildList { while (it.moveToNext()) add(it.getString(0) to it.getString(1)) }
        }

    /** The day key as the phone's `kem` copy gives it, the way a reader gets it from the server. */
    private fun dayKey(id: String): ByteArray? =
        db.readableDatabase.rawQuery(
            "SELECT bytes FROM colota_key_copies WHERE key_id = ? AND reader = ?", arrayOf(id, card.kem)
        ).use {
            if (!it.moveToFirst()) return null
            ColotaObjects.openKeyCopy(it.getBlob(0), b64(card.sign), kemPrivate)!!.second
        }

    private fun open(block: ByteArray): List<BlockPoint> {
        val (_, plaintext) = ColotaObjects.openBlock(block, b64(card.sign)) { dayKey(it) }!!
        return BlockPoints.decode(BlockPoints.unpack(plaintext))
    }

    private fun count(sql: String) = db.readableDatabase.rawQuery(sql, null).use { it.moveToFirst(); it.getInt(0) }

    private fun resetSingleton() {
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
        ApplicationProvider.getApplicationContext<Context>().deleteDatabase(DatabaseHelper.DATABASE_NAME)
    }

    private fun x25519Public(private: ByteArray) = base64(X25519PrivateKeyParameters(private, 0).generatePublicKey().encoded)

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    private fun b64(text: String) = Base64.getDecoder().decode(text)
}
