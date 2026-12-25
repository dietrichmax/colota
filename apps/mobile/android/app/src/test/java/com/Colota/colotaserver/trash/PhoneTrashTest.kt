package com.Colota.colotaserver.trash

import android.content.Context
import android.database.sqlite.SQLiteException
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.RuleServer
import com.Colota.colotaserver.StoredTrash
import com.Colota.colotaserver.TestAccount
import com.Colota.colotaserver.TrashList
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.storedTrash
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.colotaserver.trashedTimes
import com.Colota.data.DatabaseHelper
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/** What the user deletes on the phone, on its way to the account's trash and back, against [RuleServer]. */
@RunWith(RobolectricTestRunner::class)
class PhoneTrashTest {

    private class FakeKeystore : ColotaKeys.Keystore {
        val keys = mutableMapOf<String, SecretKey>()
        override fun key(alias: String): SecretKey? = keys[alias]
        override fun create(alias: String, needsUnlock: Boolean): SecretKey =
            KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }
        override fun delete(alias: String) {
            keys.remove(alias)
        }
    }

    // 2026-11-30.
    private val day = 20422
    private val trip = at(8 * 3600)..at(9 * 3600)
    private val before = trip.first - 1
    private val after = trip.last + 1
    private val inTrip = listOf(trip.first, trip.first + 600, trip.last)
    private var now = at(12 * 3600)

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val account = TestAccount()
    private val phone = account.Phone()
    private val colotaKeys =
        ColotaKeys(context.getSharedPreferences("colota_phone_trash_test", Context.MODE_PRIVATE), FakeKeystore())
    private lateinit var server: RuleServer
    private lateinit var db: DatabaseHelper
    private lateinit var sync: ColotaSync

    @Before
    fun setUp() {
        resetSingleton()
        db = DatabaseHelper.getInstance(context)
        server = RuleServer(account.id, phone.device, account.keyCheck, account.blockKey)
        colotaKeys.saveSeed(account.seed)
        sync = ColotaSync(db, colotaKeys)
        sync.start(account.id, phone.device, account.keyCheck)
    }

    @After
    fun tearDown() {
        server.close()
        db.close()
        resetSingleton()
    }

    @Test
    fun `a deleted trip leaves the phone at once and reaches the trash as an entry of its seconds`() {
        record(before, *inTrip.toLongArray(), after)
        pass()

        assertEquals(3, sync.moveToTrash("trip", listOf(trip)))
        assertEquals(listOf(before, after), timestamps())
        pass()

        val entry = server.trash().single()
        val content = JSONObject(ColotaObjects.openTrash(entry.id, entry.sealed, account.blockKey)!!)
        assertEquals("trip", content.getString("kind"))
        assertEquals("Europe/Berlin", content.getString("zone"))
        assertEquals("[[${trip.first},${trip.last}]]", content.getJSONArray("ranges").toString())
        assertEquals(3, content.getInt("points"))
        assertEquals("The server keeps the points until the entry is due", listOf(before, *inTrip.toTypedArray(), after), serverTimes())
        assertEquals(listOf(before, after), timestamps())
    }

    @Test
    fun `each deleted trip is an entry of its own, so they are restored one by one, and one without points is none`() {
        record(before, *inTrip.toLongArray(), after)

        assertEquals(2, sync.moveToTrash("trip", listOf(before..before, after..after, 0L..100L)))
        pass()

        assertEquals(2, server.trash().size)
        server.trash(server.trash().take(1))
        pass()
        assertEquals(inTrip + after, timestamps())
    }

    @Test
    fun `a point deleted before any sync still goes up, so it can be restored`() {
        // The day's first point, which the day's upload numbers count from.
        record(trip.first)
        sync.moveToTrash("point", listOf(trip.first..trip.first))
        record(after)
        pass()
        assertEquals(listOf(trip.first, after), serverTimes())

        server.trash(emptyList())
        pass()

        assertEquals(listOf(trip.first, after), timestamps())
        pass()
        assertEquals("It goes up only once", listOf(trip.first, after), serverTimes())
        assertEquals(emptyList<String>(), server.refusals())
        assertEquals(0, count("colota_phone_trash"))
    }

    @Test
    fun `an entry whose answer got lost is found in the list and not stored twice`() {
        record(before, trip.first)
        sync.moveToTrash("point", listOf(trip.first..trip.first))
        server.loseTrashAnswer = true
        pass()
        assertEquals(1, server.trash().size)

        // The phone sees it listed but can't send, then the user restores it: it must not go to the trash again.
        server.uploadsLimited = true
        pass()
        server.uploadsLimited = false
        server.trash(emptyList())
        pass()
        pass()

        assertEquals(emptyList<StoredTrash>(), server.trash())
        assertEquals(listOf(before, trip.first), timestamps())
    }

    @Test
    fun `an entry a full trash refuses keeps its points hidden and goes later`() {
        record(before, trip.first)
        pass()
        sync.moveToTrash("point", listOf(trip.first..trip.first))
        server.trashFull = true
        repeat(3) { pass() }
        assertEquals(listOf(before), timestamps())

        server.trashFull = false
        pass()

        assertEquals(1, server.trash().size)
        assertEquals(listOf(before), timestamps())
    }

    @Test
    fun `a full trash still deletes what is due, or it would never have room`() {
        record(before, trip.first, after)
        pass()
        val due = storedTrash(account.blockKey, ENTRY, trashedTimes(after..after), now, due = true)
        server.trash(listOf(due))
        server.trashFull = true
        sync.moveToTrash("point", listOf(trip.first..trip.first))

        repeat(3) { pass() }

        assertEquals(emptyList<StoredTrash>(), server.trash())
        assertEquals(listOf(before, trip.first), serverTimes())
    }

    @Test
    fun `a used up upload limit stops the pass and the entry goes with a later one`() {
        record(before, trip.first)
        pass()
        sync.moveToTrash("point", listOf(trip.first..trip.first))
        server.uploadsLimited = true
        assertEquals(Answer.RateLimited(60), pass())
        assertEquals(listOf(before), timestamps())

        server.uploadsLimited = false
        pass()
        assertEquals(1, server.trash().size)
    }

    @Test
    fun `a point recorded seconds ago waits, since a server clock behind the phone's would leave it visible`() {
        val fresh = now - 10
        record(before, fresh)
        sync.moveToTrash("point", listOf(fresh..fresh))
        pass()
        assertEquals(emptyList<StoredTrash>(), server.trash())
        assertEquals(listOf(before), timestamps())

        now += 600
        pass()
        assertEquals(1, server.trash().size)
    }

    @Test
    fun `an entry of the phone that is due goes for good like one of the browser`() {
        record(before, *inTrip.toLongArray(), after)
        sync.moveToTrash("trip", listOf(trip))
        pass()
        val entry = server.trash().single()
        server.trash(listOf(StoredTrash(entry.id, entry.sealed, entry.trashedAt, due = true)))

        repeat(3) { pass() }

        assertEquals(listOf(before, after), serverTimes())
        assertEquals(listOf(before, after), timestamps())
        assertEquals(emptyList<StoredTrash>(), server.trash())
        assertEquals(0, count("colota_trash"))
        assertEquals(0, count("colota_phone_trash"))
    }

    @Test
    fun `unpairing brings back what was trashed in the browser but not what was deleted here, sent or not`() {
        record(before, *inTrip.toLongArray(), after)
        sync.moveToTrash("point", listOf(trip.first..trip.first))
        pass()
        server.trash(server.trash() + storedTrash(account.blockKey, ENTRY, trashedTimes(after..after), now))
        pass()
        sync.moveToTrash("point", listOf(trip.last..trip.last))
        assertEquals(listOf(before, trip.first + 600), timestamps())

        sync.forget()

        assertEquals(listOf(before, trip.first + 600, after), timestamps())
        assertEquals(0, count("colota_trash"))
        assertEquals(0, count("colota_phone_trash"))
    }

    @Test
    fun `a delete that fails halfway moves nothing, so no point is hidden without an entry`() {
        record(before, trip.first)
        db.writableDatabase.execSQL(
            "CREATE TEMP TRIGGER full BEFORE INSERT ON main.colota_trash WHEN NEW.timestamp = ${trip.first} " +
                "BEGIN SELECT RAISE(ABORT, 'full'); END"
        )

        assertThrows(SQLiteException::class.java) {
            sync.moveToTrash("trip", listOf(before..before, trip.first..trip.first))
        }

        assertEquals(listOf(before, trip.first), timestamps())
        assertEquals(0, count("colota_phone_trash"))
    }

    @Test
    fun `a point an import adds during the delete stays until it is sent, then hides, and its day still goes up`() {
        record(before)
        // Runs between marking the days and moving the points; the id is above the last marked one.
        db.writableDatabase.execSQL(
            "CREATE TEMP TRIGGER import AFTER UPDATE OF seen_id ON main.colota_state WHEN NEW.seen_id = 1 BEGIN " +
                "INSERT INTO locations (latitude, longitude, timestamp, created_at) " +
                "VALUES (48.0, 11.5, ${trip.first}, 0); END"
        )

        assertEquals(1, sync.moveToTrash("trip", listOf(before..trip.last)))
        assertEquals(listOf(trip.first), timestamps())
        record(after)
        repeat(2) { pass() }

        assertEquals(listOf(before, trip.first, after), serverTimes())
        assertEquals(listOf(after), timestamps())
        assertEquals(emptyList<String>(), server.refusals())
    }

    @Test
    fun `a phone without an account keeps its points, since no server would hold them`() {
        record(before)
        sync.forget()

        assertThrows(IllegalStateException::class.java) { sync.moveToTrash("point", listOf(before..before)) }

        assertEquals(listOf(before), timestamps())
    }

    @Test
    fun `an unchanged trash is applied again from the last list, so a point sealed since then hides too`() = runBlocking {
        record(trip.first)
        val list = listOf(storedTrash(account.blockKey, ENTRY, trashedTimes(trip), now))
        val api = mockk<ColotaApi>()
        coEvery { api.trash(null) } returns Answer.Ok(TrashList("\"tag\"", list))
        coEvery { api.trash("\"tag\"") } returns Answer.Ok(null)

        sync.syncTrash(api) { now }
        assertEquals("It waits for its block", listOf(trip.first), timestamps())
        sync.seal(now)
        sync.syncTrash(api) { now }

        assertEquals(emptyList<Long>(), timestamps())
        coVerify(exactly = 1) { api.trash(null) }
    }

    @Test
    fun `an unchanged trash is purged again from the last list, so a purge that failed goes on`() = runBlocking {
        record(trip.first)
        pass()
        val due = listOf(storedTrash(account.blockKey, ENTRY, trashedTimes(trip), now, due = true))
        val api = mockk<ColotaApi>()
        coEvery { api.trash(null) } returns Answer.Ok(TrashList("\"tag\"", due))
        coEvery { api.trash("\"tag\"") } returns Answer.Ok(null)
        coEvery { api.eachDay(any(), any(), any(), any()) } returns Answer.Retry(503)
        // A new instance, since the pass above left its list in memory.
        val sync = ColotaSync(db, colotaKeys)

        repeat(2) { assertEquals(Answer.Retry(503), sync.syncTrash(api) { now }) }

        coVerify(exactly = 1) { api.trash(null) }
        coVerify(exactly = 2) { api.eachDay(any(), any(), any(), any()) }
    }

    /** One pass as [com.Colota.colotaserver.sync.ColotaUploads] runs it, a minute after the last. */
    private fun pass(): Answer<Unit> = runBlocking {
        withTimeout(30_000) {
            now += 60
            server.now = now
            sync.sync(server.api) { now }
            sync.syncTrash(server.api) { now }
        }
    }

    private fun record(vararg times: Long) {
        for (time in times) db.saveLocation(latitude = 48.0, longitude = 11.5, timestamp = time)
        db.writableDatabase.execSQL("UPDATE locations SET time_zone = 'Europe/Berlin'")
    }

    private fun at(seconds: Int) = day * 86_400L + seconds

    private fun serverTimes() = server.points(day).map { day * 86_400L + it.time }.sorted()

    private fun timestamps(): List<Long> =
        db.readableDatabase.rawQuery("SELECT timestamp FROM locations ORDER BY timestamp", null)
            .use { buildList { while (it.moveToNext()) add(it.getLong(0)) } }

    private fun count(table: String): Int =
        db.readableDatabase.rawQuery("SELECT COUNT(*) FROM $table", null).use { it.moveToFirst(); it.getInt(0) }

    private fun resetSingleton() {
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
        context.deleteDatabase(DatabaseHelper.DATABASE_NAME)
    }

    private companion object {
        const val ENTRY = "6f1c2b8e-0d4a-4c43-9a51-2f7e8d3b1a90"
    }
}
