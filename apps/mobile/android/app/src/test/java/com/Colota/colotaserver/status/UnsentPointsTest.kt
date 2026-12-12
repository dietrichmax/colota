package com.Colota.colotaserver.status

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.blocks.PointRows
import com.Colota.colotaserver.format.BlockHeader
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.keys.SeedKeys
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.data.DatabaseHelper
import io.mockk.every
import io.mockk.mockk
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.Base64
import kotlin.random.Random

/** The unsent points a status reports: what the server would lack if the phone were lost now. */
@RunWith(RobolectricTestRunner::class)
class UnsentPointsTest {

    private val day = 20787
    private val noon = day * 86_400L + 43_200
    private val seed = Random(1).nextBytes(32)
    private val keyCheck = SeedKeys.keyCheck(seed)
    private val keys = mockk<ColotaKeys> { every { blockKey(any()) } returns SeedKeys.block(seed) }
    private lateinit var db: DatabaseHelper
    private lateinit var sync: ColotaSync

    @Before
    fun setUp() {
        resetSingleton()
        db = DatabaseHelper.getInstance(ApplicationProvider.getApplicationContext())
        sync = ColotaSync(db, keys)
        sync.start(base64(Random(4).nextBytes(16)), base64(Random(5).nextBytes(16)), keyCheck)
    }

    @After
    fun tearDown() {
        db.close()
        resetSingleton()
    }

    @Test
    fun `points no stored block holds are unsent, up to the pass's start, so a pass that went through shows none`() {
        // A point the day before first, so this day's upload numbers are not its locations ids.
        save(day - 1, 100)
        save(day, 100)
        save(day, 200)
        sync.seal(noon)
        val upTo = newest()
        save(day, 300)

        assertEquals(3 to (day - 1) * 86_400L + 100, UnsentPoints.read(db.readableDatabase, upTo))
        storeAll()
        assertEquals(0 to null, UnsentPoints.read(db.readableDatabase, upTo))

        // Sealed and stored, then planned again with nothing left: a clean day counts none, a new point does.
        sync.seal(noon)
        storeAll()
        sync.seal(noon)
        assertEquals("The days are clean, so no point is checked", 0, count("colota_days WHERE dirty = 1"))
        assertEquals(0 to null, unsent())
        save(day, 400)
        assertEquals(1 to day * 86_400L + 400, unsent())
        db.writableDatabase.execSQL("INSERT INTO colota_history (id) VALUES (?)", arrayOf(newest()))
        assertEquals("The account's history is the server's already", 0 to null, unsent())
    }

    @Test
    fun `a day still waiting to be sealed counts, as when enough blocks wait already`() {
        save(day - 1, 100)
        save(day, 100)
        ColotaSync(db, keys, maxPendingBytes = 1).seal(noon)
        assertEquals("The day before has no block yet", 0, count("colota_blocks WHERE day = ${day - 1}"))

        assertEquals(2 to (day - 1) * 86_400L + 100, unsent())
    }

    @Test
    fun `a stored summary doesn't cover the day's points, since it is a series of its own`() {
        save(day - 1, 100)
        save(day - 1, 200)
        sync.seal(noon)
        db.writableDatabase.execSQL("UPDATE colota_blocks SET state = 1 WHERE kind = '${BlockHeader.SUMMARY}'")
        assertEquals("Only the summary is stored", 1, count("colota_blocks WHERE state = 1"))

        assertEquals(2 to (day - 1) * 86_400L + 100, unsent())
    }

    private fun save(day: Int, offset: Long) =
        db.saveLocation(latitude = 48.0, longitude = 11.5, timestamp = day * 86_400L + offset)

    private fun newest() = PointRows.newestId(db.readableDatabase)

    private fun unsent() = UnsentPoints.read(db.readableDatabase, newest())

    private fun count(from: String) =
        db.readableDatabase.rawQuery("SELECT COUNT(*) FROM $from", null).use { it.moveToFirst(); it.getInt(0) }

    /** The server took every pending block, which sets their days dirty again. */
    private fun storeAll() = db.writableDatabase.run {
        execSQL("UPDATE colota_blocks SET state = 1")
        execSQL("UPDATE colota_days SET dirty = 1")
    }

    private fun resetSingleton() {
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
        ApplicationProvider.getApplicationContext<Context>().deleteDatabase(DatabaseHelper.DATABASE_NAME)
    }

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
}
