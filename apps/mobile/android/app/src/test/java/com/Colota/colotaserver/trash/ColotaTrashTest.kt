package com.Colota.colotaserver.trash

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.StoredTrash
import com.Colota.colotaserver.TestAccount
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.storedTrash
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.colotaserver.trashedDays
import com.Colota.colotaserver.trashedTimes
import com.Colota.data.DatabaseHelper
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.LocalDate
import java.util.Base64
import java.util.TimeZone
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import kotlin.random.Random

/** Software AES keys stand in for the Keystore, which Robolectric doesn't have. */
@RunWith(RobolectricTestRunner::class)
class ColotaTrashTest {

    private class FakeKeystore : ColotaKeys.Keystore {
        val keys = mutableMapOf<String, SecretKey>()
        override fun key(alias: String): SecretKey? = keys[alias]
        override fun create(alias: String, needsUnlock: Boolean): SecretKey =
            KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }
        override fun delete(alias: String) {
            keys.remove(alias)
        }
    }

    // 2026-11-30, a Monday.
    private val day = 20422
    private val date = LocalDate.ofEpochDay(day.toLong())
    private val phoneZone = TimeZone.getDefault()
    private val account = TestAccount()
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val colotaKeys =
        ColotaKeys(context.getSharedPreferences("colota_trash_test", Context.MODE_PRIVATE), FakeKeystore())
    private lateinit var db: DatabaseHelper
    private lateinit var sync: ColotaSync

    @Before
    fun setUp() {
        resetSingleton()
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"))
        db = DatabaseHelper.getInstance(ApplicationProvider.getApplicationContext())
        colotaKeys.saveSeed(account.seed)
        sync = ColotaSync(db, colotaKeys)
        sync.start(account.id, account.Phone().device, account.keyCheck)
    }

    @After
    fun tearDown() {
        db.close()
        resetSingleton()
        TimeZone.setDefault(phoneZone)
    }

    @Test
    fun `a trashed date leaves every screen and comes back whole once the entry is restored`() {
        val morning = save(8 * 3600, note = "breakfast")
        val nextDay = save(30 * 3600)
        sync.seal(nowSeconds())
        val before = row(morning)

        assertEquals(1, sync.trash.apply(listOf(entry(date, date))))
        assertEquals(listOf(nextDay), ids())

        assertEquals(1, sync.trash.apply(emptyList()))
        assertEquals(listOf(morning, nextDay), ids())
        assertEquals("every column comes back as it was", before, row(morning))
    }

    @Test
    fun `a point counts by its local date in its own zone, as the browser decides it`() {
        // 23:30 UTC on the day before is already the trashed date in Berlin, but not in New York.
        val berlin = save(-1800, zone = "Europe/Berlin")
        val newYork = save(-1800, zone = "America/New_York")
        sync.seal(nowSeconds())

        sync.trash.apply(listOf(entry(date, date)))

        assertEquals(listOf(newYork), ids())
        assertTrue(berlin !in ids())
    }

    @Test
    fun `points recorded after the trashing stay, so a trashed today fills again`() {
        val before = save(8 * 3600)
        val after = save(9 * 3600)
        sync.seal(nowSeconds())

        sync.trash.apply(listOf(entry(date, date, trashedAt = day * 86_400L + 8 * 3600)))

        assertEquals(listOf(after), ids())
        assertTrue(before !in ids())
    }

    @Test
    fun `a trashed trip hides its first and last second and what lies between, and the rest of the day stays`() {
        val trip = 8 * 3600L..9 * 3600L
        val before = save(trip.first - 1)
        // A zone counts for dates only.
        val hidden = listOf(save(trip.first, zone = "Pacific/Auckland"), save(trip.first + 600), save(trip.last))
        val after = save(trip.last + 1)
        val single = save(20 * 3600)
        sync.seal(nowSeconds())

        assertEquals(4, sync.trash.apply(listOf(times(20 * 3600L..20 * 3600L, trip))))
        assertEquals(listOf(before, after), ids())

        sync.trash.apply(emptyList())
        assertEquals((hidden + before + after + single).sorted(), ids())
    }

    @Test
    fun `points recorded after the trashing stay in a trashed time span too`() {
        save(8 * 3600)
        val after = save(8 * 3600 + 1)
        sync.seal(nowSeconds())

        sync.trash.apply(listOf(times(0L..86_399L, trashedAt = at(8 * 3600))))

        assertEquals(listOf(after), ids())
    }

    @Test
    fun `an entry that doesn't open hides nothing, and what it hid stays hidden while the server lists it`() {
        val morning = save(8 * 3600)
        val evening = save(20 * 3600)
        sync.seal(nowSeconds())
        val whole = entry(date, date)
        val broken = StoredTrash(whole.id, whole.sealed.copyOf().also { it[20]++ }, whole.trashedAt, due = false)

        assertEquals(0, sync.trash.apply(listOf(broken)))
        assertEquals(listOf(morning, evening), ids())

        sync.trash.apply(listOf(times(8 * 3600L..8 * 3600L)))
        assertEquals(0, sync.trash.apply(listOf(broken)))
        assertEquals(listOf(evening), ids())
    }

    @Test
    fun `a phone that holds another account's key moves no point, neither away nor back`() {
        save(8 * 3600)
        val evening = save(20 * 3600)
        sync.seal(nowSeconds())
        sync.trash.apply(listOf(times(8 * 3600L..8 * 3600L)))
        colotaKeys.saveSeed(TestAccount(Random(9).nextBytes(32)).seed)

        assertEquals(0, sync.trash.apply(emptyList()))
        assertEquals(0, sync.trash.apply(listOf(entry(date, date))))

        assertEquals(listOf(evening), ids())
    }

    @Test
    fun `a point no block holds yet waits for its block, or it would come back with a number that is never sent`() {
        save(8 * 3600)
        sync.seal(nowSeconds())
        val unsealed = save(9 * 3600)

        sync.trash.apply(listOf(entry(date, date)))
        assertEquals(listOf(unsealed), ids())

        storeAll()
        sync.seal(nowSeconds())
        sync.trash.apply(listOf(entry(date, date)))
        assertEquals(emptyList<Long>(), ids())
    }

    @Test
    fun `a point two entries cover stays hidden until both are restored`() {
        val point = save(8 * 3600)
        sync.seal(nowSeconds())
        val day = entry(date, date, id = "day")
        val week = entry(date.minusDays(3), date.plusDays(3), id = "week")
        sync.trash.apply(listOf(day, week))

        sync.trash.apply(listOf(week))
        assertEquals(emptyList<Long>(), ids())

        sync.trash.apply(emptyList())
        assertEquals(listOf(point), ids())
    }

    @Test
    fun `an unpairing phone gets its trashed points back, since no server is left to restore or delete them`() {
        val point = save(8 * 3600)
        sync.seal(nowSeconds())
        sync.trash.apply(listOf(entry(date, date)))

        sync.forget()

        assertEquals(listOf(point), ids())
        assertEquals(0, count("colota_trash"))
    }

    @Test
    fun `a restored entry plans its day again, so a block left unreplaced while points were away gets replaced`() {
        save(8 * 3600)
        sync.seal(nowSeconds())
        sync.trash.apply(listOf(entry(date, date)))
        db.writableDatabase.execSQL("UPDATE colota_days SET dirty = 0")

        sync.trash.apply(emptyList())

        assertEquals(1, count("colota_days WHERE dirty = 1"))
    }

    private fun entry(from: LocalDate, to: LocalDate, trashedAt: Long = nowSeconds(), id: String = "entry") =
        storedTrash(account.blockKey, id, trashedDays(from, to), trashedAt)

    private fun times(vararg offsets: LongRange, trashedAt: Long = nowSeconds()) = storedTrash(
        account.blockKey, "entry",
        trashedTimes(*offsets.map { at(it.first)..at(it.last) }.toTypedArray()), trashedAt
    )

    private fun at(offset: Long) = day * 86_400L + offset

    /** What the upload pass does once the server holds a block. */
    private fun storeAll() = db.writableDatabase.run {
        execSQL("UPDATE colota_blocks SET state = 1")
        execSQL("UPDATE colota_days SET dirty = 1")
    }

    private fun nowSeconds() = (day + 2) * 86_400L

    private fun save(offset: Long, zone: String = "UTC", note: String? = null): Long {
        val id = db.saveLocation(latitude = 48.0, longitude = 11.5, timestamp = day * 86_400L + offset)
        db.writableDatabase.execSQL(
            "UPDATE locations SET time_zone = ?, note = ? WHERE id = ?", arrayOf<Any?>(zone, note, id)
        )
        return id
    }

    private fun ids(): List<Long> = db.readableDatabase.rawQuery("SELECT id FROM locations ORDER BY id", null).use {
        buildList { while (it.moveToNext()) add(it.getLong(0)) }
    }

    private fun row(id: Long): List<String?> =
        db.readableDatabase.rawQuery("SELECT * FROM locations WHERE id = ?", arrayOf(id.toString())).use { cursor ->
            cursor.moveToFirst()
            List(cursor.columnCount) { cursor.getString(it) }
        }

    private fun count(from: String): Int =
        db.readableDatabase.rawQuery("SELECT COUNT(*) FROM $from", null).use { it.moveToFirst(); it.getInt(0) }

    private fun resetSingleton() {
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
        ApplicationProvider.getApplicationContext<Context>().deleteDatabase(DatabaseHelper.DATABASE_NAME)
    }

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
}
