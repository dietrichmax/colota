package com.Colota.colotaserver.trash

import android.content.Context
import android.database.sqlite.SQLiteException
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.RuleServer
import com.Colota.colotaserver.StoredTrash
import com.Colota.colotaserver.TestAccount
import com.Colota.colotaserver.format.BlockPoints
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.storedTrash
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.colotaserver.sync.ColotaUploads
import com.Colota.colotaserver.trashedDays
import com.Colota.colotaserver.trashedTimes
import com.Colota.data.ColotaTables
import com.Colota.data.DatabaseHelper
import com.Colota.data.inTransaction
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.LocalDate
import java.util.TimeZone
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/** Deleting a due trash entry for good, against [RuleServer], which keeps the server's upload and delete rules. */
@RunWith(RobolectricTestRunner::class)
class ColotaPurgeTest {

    private class FakeKeystore : ColotaKeys.Keystore {
        val keys = mutableMapOf<String, SecretKey>()
        override fun key(alias: String): SecretKey? = keys[alias]
        override fun create(alias: String, needsUnlock: Boolean): SecretKey =
            KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }
        override fun delete(alias: String) {
            keys.remove(alias)
        }
    }

    // 2026-11-30 in Berlin, an hour ahead of UTC: its first half hour lies in the UTC day before.
    private val date = LocalDate.of(2026, 11, 30)
    private val day = date.toEpochDay().toInt()
    private val dayBeforeNoon = at(day - 1, 11 * 3600)
    private val justAfterMidnight = at(day - 1, 23 * 3600 + 1800)
    private val morning = at(day, 7 * 3600)
    private val nextDay = at(day + 1, 9 * 3600)
    private val recorded = (day + 3) * 86_400L

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val phoneZone = TimeZone.getDefault()
    private val account = TestAccount()
    private val entry = trash("6f1c2b8e-0d4a-4c43-9a51-2f7e8d3b1a90", trashedDays(date), due = true)
    private val phone = account.Phone()
    private val colotaKeys =
        ColotaKeys(context.getSharedPreferences("colota_purge_test", Context.MODE_PRIVATE), FakeKeystore())
    private lateinit var server: RuleServer
    private lateinit var db: DatabaseHelper

    @Before
    fun setUp() {
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/Berlin"))
        fresh()
    }

    @After
    fun tearDown() {
        server.close()
        db.close()
        resetSingleton()
        TimeZone.setDefault(phoneZone)
    }

    @Test
    fun `a due entry leaves the server and the phone for good, and the rest of the UTC days it touched stays`() {
        val (kept, gone) = recordAndTrash()

        settle()

        assertServerHolds(kept)
        assertEquals(kept, timestamps())
        assertTrue(gone.none { it in serverTimes() })
        assertCleanedUp()
    }

    @Test
    fun `a single point leaves the server and the phone for good, and no other day is deleted for it`() {
        val times = record()
        server.trash(listOf(trash(entry.id, trashedTimes(justAfterMidnight..justAfterMidnight), true)))

        settle()

        assertServerHolds(times - justAfterMidnight)
        assertEquals(times - justAfterMidnight, timestamps())
        assertEquals(setOf(day - 1), server.state().deletions.keys)
        assertCleanedUp()
    }

    @Test
    fun `a trip over UTC midnight leaves both its days, and a range without points deletes nothing`() {
        val times = record()
        server.trash(listOf(trash(entry.id, trashedTimes(0L..5L, justAfterMidnight..morning), true)))

        settle()

        assertServerHolds(listOf(dayBeforeNoon, nextDay))
        assertEquals(listOf(dayBeforeNoon, nextDay), timestamps())
        assertEquals(setOf(day - 1, day), server.state().deletions.keys)
        assertCleanedUp()
    }

    @Test
    fun `a due entry whose day still has a block to send doesn't hold up the ones after it`() {
        val times = record()
        server.uploadsLimited = true
        val early = at(day - 20, 12 * 3600)
        db.saveLocation(latitude = 48.2, longitude = 11.7, timestamp = early)
        val blocked = trash("0b6d1f7a-3c2e-4e8b-8f1d-5a9c7e2b4d61", trashedTimes(early..early), due = true)
        server.trash(listOf(blocked, trash(entry.id, trashedTimes(morning..morning), due = true)))

        settle(passes = 1)
        assertEquals(listOf(blocked.id), server.trash().map { it.id })
        assertTrue(morning !in serverTimes())

        server.uploadsLimited = false
        settle()
        assertServerHolds(times - morning)
        assertTrue(early !in timestamps())
        assertEquals("the blocked one's point went up and then for good", 0, server.points(day - 20).size)
        assertEquals(emptyList<StoredTrash>(), server.trash())
        assertCleanedUp()
    }

    @Test
    fun `a day kept by a purge that unpairing cut short isn't deleted with the next entry`() {
        val times = record()
        val nothing = BlockPoints.encode(emptyList())
        db.writableDatabase.execSQL("INSERT INTO colota_purge_days VALUES (?, ?)", arrayOf<Any>(day + 1, nothing))
        server.trash(listOf(trash(entry.id, trashedTimes(morning..morning), due = true)))

        settle()

        assertServerHolds(times - morning)
        assertEquals(setOf(day), server.state().deletions.keys)
        assertCleanedUp()
    }

    @Test
    fun `a point recorded after its time span was trashed stays on the server when the span goes for good`() {
        record()
        db.writableDatabase.execSQL("DELETE FROM locations WHERE timestamp = $morning")
        val span = trashedTimes(dayBeforeNoon..nextDay)
        server.trash(listOf(storedTrash(account.blockKey, entry.id, span, trashedAt = morning - 1, due = true)))

        settle()

        assertServerHolds(listOf(morning, nextDay))
        assertEquals("the phone deleted the other one before", listOf(nextDay), timestamps())
        assertCleanedUp()
    }

    @Test
    fun `a due entry that doesn't open ends without deleting a point, and the next one still goes`() {
        val times = record()
        val broken = trash("0b6d1f7a-3c2e-4e8b-8f1d-5a9c7e2b4d61", "{}", due = true)
        server.trash(listOf(broken, trash(entry.id, trashedTimes(morning..morning), true)))

        settle(passes = 1)
        assertEquals(listOf(entry.id), server.trash().map { it.id })
        assertServerHolds(times)

        settle()
        assertServerHolds(times - morning)
        assertCleanedUp()
    }

    @Test
    fun `a point deleted on the phone stays on the server in a block of its own and doesn't come back to the phone`() {
        val (kept, _) = recordAndTrash()
        val deletedHere = db.readableDatabase
            .rawQuery("SELECT id FROM locations WHERE timestamp = $dayBeforeNoon", null)
            .use { it.moveToFirst(); it.getLong(0) }
        db.deleteLocations(listOf(deletedHere))

        settle()

        assertServerHolds(kept)
        assertEquals(kept - dayBeforeNoon, timestamps())
        val series = db.readableDatabase.rawQuery("SELECT series FROM colota_days WHERE day = ${day - 1}", null)
            .use { it.moveToFirst(); it.getString(0) }
        assertTrue("a series no block of the day replaces", server.blocks(day - 1).single().series != series)
        assertCleanedUp()
    }

    /** Between the delete and the next upload, the phone's unsent block is the only copy of such a point. */
    @Test
    fun `a purge while the phone's clock runs ahead keeps the points deleted on the phone once the clock is right`() {
        val (kept, _) = recordAndTrash()
        db.writableDatabase.execSQL("DELETE FROM locations WHERE timestamp = $dayBeforeNoon")
        val ahead = 3 * 86_400L
        settle(skew = -ahead, from = recorded + ahead)
        assertTrue("sealed ahead of the server", "out_of_range" in server.refusals())
        assertTrue(dayBeforeNoon !in serverTimes())

        settle(from = recorded + 600)

        assertEquals(emptyList<String>(), server.lost())
        assertEquals(kept, serverTimes())
        assertCleanedUp()
    }

    @Test
    fun `a point of an entry not due yet goes up again and stays hidden, so restoring it later still works`() {
        val (kept, _) = recordAndTrash(
            trash("0b6d1f7a-3c2e-4e8b-8f1d-5a9c7e2b4d61", trashedDays(date.minusDays(1)))
        )

        settle()

        assertServerHolds(kept)
        assertEquals(kept - dayBeforeNoon, timestamps())
        assertEquals(1, count("colota_trash"))
    }

    @Test
    fun `a phone clock behind the server's seals the deleted days after the delete, or they would read as deleted`() {
        val (kept, _) = recordAndTrash(skew = 600)

        settle(skew = 600)

        assertServerHolds(kept)
        assertCleanedUp()
    }

    @Test
    fun `an entry waits while a block of its days is unsent, or a point of it would go up after the entry ended`() {
        val (kept, gone) = recordAndTrash()
        val late = at(day, 9 * 3600)
        db.saveLocation(latitude = 48.0, longitude = 11.5, timestamp = late)
        server.uploadsLimited = true
        runBlocking { pass(recorded + 60) }
        assertEquals("sealed and hidden, not sent", 1, count("colota_trash WHERE timestamp = $late"))

        server.uploadsLimited = false
        settle()

        assertServerHolds(kept)
        assertTrue((gone + late).none { it in serverTimes() })
        assertCleanedUp()
    }

    @Test
    fun `a block of another day that waits through the delete is stored after it`() {
        val (kept, _) = recordAndTrash()
        val early = at(day - 20, 12 * 3600)
        db.saveLocation(latitude = 48.2, longitude = 11.7, timestamp = early)
        server.uploadsLimited = true
        runBlocking { pass(recorded + 60) }

        server.uploadsLimited = false
        settle()

        assertEquals(emptyList<String>(), server.refusals())
        assertEquals(listOf(12 * 3600), server.points(day - 20).map { it.time })
        assertEquals(kept, serverTimes())
        assertCleanedUp()
    }

    @Test
    fun `a purge killed at any write or with a delete answer lost finishes later and loses nothing`() {
        val (kept, gone) = recordAndTrash()
        val writes = scenario(crashAt = 0).first
        for (crashAt in 1..writes) {
            fresh()
            recordAndTrash()
            assertTrue("write $crashAt was never killed", scenario(crashAt).second)
            assertEquals("killed at write $crashAt", kept, serverTimes())
            assertTrue("killed at write $crashAt", gone.none { it in timestamps() })
            assertCleanedUp()
        }
        fresh()
        recordAndTrash()
        server.loseDeleteOf = 1
        runBlocking { pass(recorded + 60) }
        // A point that arrives late for a day being deleted goes up before the delete is sent again.
        val late = at(day - 1, 20 * 3600)
        db.saveLocation(latitude = 48.1, longitude = 11.6, timestamp = late)
        settle()
        // The late point's summary replaces one the delete took, which it tries again each time a block of its day
        // goes through, until the delete is resent.
        val refusals = server.refusals()
        assertEquals(emptyList<String>(), refusals.filter { it != "overlap" })
        assertTrue("the summary of the late point", "overlap" in refusals)
        assertEquals(emptyList<String>(), server.lost())
        assertEquals((kept + late).sorted(), serverTimes())
        assertCleanedUp()
    }

    @Test
    fun `a purge a server restore undid runs again, and the phone's points don't land on the server twice`() {
        val (kept, _) = recordAndTrash()
        val backup = server.state()
        settle()

        server.restoreBackup(backup)
        settle(passes = 6, from = recorded + 600)

        assertServerHolds(kept)
        assertEquals(kept, timestamps())
        assertCleanedUp()
    }

    @Test
    fun `a restore of a backup from before the entry brings its points back once, since the backup holds them`() {
        val (kept, gone) = recordAndTrash()
        val backup = server.state().let { RuleServer.State(it.live, it.replaced, it.deletions, restoreId = it.restoreId) }
        settle()

        server.restoreBackup(backup)
        settle(passes = 6, from = recorded + 600)

        assertServerHolds((kept + gone).sorted())
        assertEquals("the phone deleted them for good", kept, timestamps())
        assertCleanedUp()
    }

    @Test
    fun `a rebuild whose delete the server refused is compared again, so a point sent since the backup goes up`() {
        val (kept, gone) = recordAndTrash()
        val backup = server.state().let { RuleServer.State(it.live, it.replaced, it.deletions, restoreId = it.restoreId) }
        settle()
        val late = at(day - 1, 20 * 3600)
        db.saveLocation(latitude = 48.1, longitude = 11.6, timestamp = late)
        settle(from = recorded + 300)

        server.restoreBackup(backup)
        server.refuseDeleteOf = 1
        settle(passes = 6, from = recorded + 900)

        assertServerHolds((kept + gone + late).sorted())
        assertCleanedUp()
    }

    @Test
    fun `a purge that hasn't read its days yet doesn't keep the phone from comparing them after a restore`() {
        val (kept, _) = recordAndTrash()
        val backup = server.state()
        val late = at(day + 1, 12 * 3600)
        db.saveLocation(latitude = 48.1, longitude = 11.6, timestamp = late)
        runBlocking { sync().sync(server.api) { recorded + 60 } }
        // As the purge writes it before its read, which a read that failed leaves in place.
        db.writableDatabase.execSQL("INSERT INTO colota_purge (entry, read) VALUES (?, 0)", arrayOf(entry.id))

        server.restoreBackup(backup)
        val later = at(day + 1, 13 * 3600)
        db.saveLocation(latitude = 48.1, longitude = 11.6, timestamp = later)
        settle(passes = 6, from = recorded + 600)

        assertServerHolds((kept + late + later).sorted())
        assertCleanedUp()
    }

    @Test
    fun `a day the server deleted before its answer got lost keeps the phone's points through a bulk delete`() {
        val (kept, _) = recordAndTrash()
        server.loseDeleteOf = 1
        runBlocking { pass(recorded + 60) }

        db.deleteOlderThan(0)
        settle(from = recorded + 60)

        assertServerHolds(kept)
        assertEquals("only the day the server still held went", listOf(dayBeforeNoon), timestamps())
        assertCleanedUp()
    }

    private fun trash(id: String, content: String, due: Boolean = false) =
        storedTrash(account.blockKey, id, content, recorded, due)

    /** Records the points of three dates, uploads them, then trashes [entry] and [also]. */
    private fun recordAndTrash(also: StoredTrash? = null, skew: Long = 0): Pair<List<Long>, List<Long>> {
        record(skew)
        server.trash(listOfNotNull(entry, also))
        return listOf(dayBeforeNoon, nextDay) to listOf(justAfterMidnight, morning)
    }

    private fun record(skew: Long = 0): List<Long> = runBlocking {
        val times = listOf(dayBeforeNoon, justAfterMidnight, morning, nextDay)
        for (time in times) db.saveLocation(latitude = 48.0, longitude = 11.5, timestamp = time)
        server.now = recorded + skew
        assertEquals(Answer.Ok(Unit), sync().sync(server.api) { recorded })
        times
    }

    /** A few passes a minute apart, as [ColotaUploads] runs them, enough to delete, upload again and end. */
    private fun settle(skew: Long = 0, passes: Int = 4, from: Long = recorded) = runBlocking {
        var now = from
        repeat(passes) {
            now += 60
            server.now = now + skew
            pass(now)
        }
    }

    /**
     * The settling passes with write [crashAt] killed, as a process dies there, then passes without a fault. Returns
     * how many writes the faulty passes made and whether one was killed.
     */
    private fun scenario(crashAt: Int): Pair<Int, Boolean> = runBlocking {
        armCrash(crashAt)
        var killed = false
        var now = recorded
        repeat(4) {
            now += 60
            server.now = now
            try {
                pass(now)
            } catch (e: SQLiteException) {
                if (e.message?.contains("killed") != true) throw e
                killed = true
                disarm()
            }
        }
        val writes = db.writableDatabase.run {
            inTransaction { rawQuery("SELECT n FROM temp.crash", null).use { it.moveToFirst(); it.getInt(0) } }
        }
        disarm()
        repeat(3) {
            now += 60
            server.now = now
            pass(now)
        }
        writes to killed
    }

    /** One pass of [ColotaUploads] on a new [ColotaSync], as after a restart. */
    private suspend fun pass(now: Long) = withTimeout(30_000) {
        val sync = sync()
        sync.sync(server.api) { now }
        val trash = (server.api.trash() as Answer.Ok).value!!.entries
        sync.applyTrash(trash)
        sync.purge(server.api, trash) { now }
    }

    private fun sync() = ColotaSync(db, colotaKeys)

    private fun assertServerHolds(times: List<Long>) {
        assertEquals(emptyList<String>(), server.refusals())
        assertEquals(emptyList<String>(), server.lost())
        assertEquals(times, serverTimes())
    }

    private fun assertCleanedUp() {
        assertEquals("the entry ended", emptyList<StoredTrash>(), server.trash().filter { it.id == entry.id })
        assertEquals(0, count("colota_purge"))
        assertEquals(0, count("colota_purge_days"))
        assertEquals(0, count("colota_trash WHERE entry = '${entry.id}'"))
        assertEquals(emptyList<String>(), server.wrongSummaries())
    }

    private fun serverTimes() =
        (day - 2..day + 2).flatMap { d -> server.points(d).map { at(d, it.time) } }.sorted()

    private fun timestamps(): List<Long> =
        db.readableDatabase.rawQuery("SELECT timestamp FROM locations ORDER BY timestamp", null)
            .use { buildList { while (it.moveToNext()) add(it.getLong(0)) } }

    private fun count(from: String) =
        db.readableDatabase.rawQuery("SELECT COUNT(*) FROM $from", null).use { it.moveToFirst(); it.getInt(0) }

    /** Throws inside the [crashAt]th insert, update or delete on a Colota table, which rolls its transaction back. */
    private fun armCrash(crashAt: Int) = db.writableDatabase.run {
        execSQL("DROP TABLE IF EXISTS temp.crash")
        execSQL("CREATE TEMP TABLE crash (at INTEGER, n INTEGER)")
        execSQL("INSERT INTO temp.crash VALUES ($crashAt, 0)")
        with(ColotaTables) {
            for (table in listOf(STATE, DAYS, BLOCKS, TRASH, PURGE, PURGE_DAYS)) {
                for (op in listOf("INSERT", "UPDATE", "DELETE")) {
                    execSQL(
                        "CREATE TEMP TRIGGER crash_${table}_$op BEFORE $op ON main.$table BEGIN " +
                            "UPDATE crash SET n = n + 1; " +
                            "SELECT RAISE(ABORT, 'killed') WHERE (SELECT n = at FROM crash); END"
                    )
                }
            }
        }
    }

    private fun disarm() = db.writableDatabase.execSQL("UPDATE temp.crash SET at = 0")

    private fun fresh() {
        if (::server.isInitialized) server.close()
        if (::db.isInitialized) db.close()
        resetSingleton()
        context.deleteDatabase(DatabaseHelper.DATABASE_NAME)
        db = DatabaseHelper.getInstance(context)
        server = RuleServer(account.id, phone.device, account.keyCheck, account.blockKey)
        colotaKeys.saveSeed(account.seed)
        sync().start(account.id, phone.device, account.keyCheck)
    }

    private fun at(day: Int, seconds: Int) = day * 86_400L + seconds

    private fun resetSingleton() =
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
}
