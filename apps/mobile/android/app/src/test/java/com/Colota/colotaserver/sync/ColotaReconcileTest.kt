package com.Colota.colotaserver.sync

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.RuleServer
import com.Colota.colotaserver.TestAccount
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.takeover.HistoryMismatch
import com.Colota.data.DatabaseHelper
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.TimeZone
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/** After the server restored a backup, the phone compares its days with the server's and sends what it lacks. */
@RunWith(RobolectricTestRunner::class)
class ColotaReconcileTest {

    private class FakeKeystore : ColotaKeys.Keystore {
        val keys = mutableMapOf<String, SecretKey>()
        override fun key(alias: String): SecretKey? = keys[alias]
        override fun create(alias: String, needsUnlock: Boolean): SecretKey =
            KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }
        override fun delete(alias: String) {
            keys.remove(alias)
        }
    }

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val day = 20787
    private val phoneZone = TimeZone.getDefault()
    private val account = TestAccount()
    private val phone = account.Phone()
    private val colotaKeys =
        ColotaKeys(context.getSharedPreferences("colota_reconcile_test", Context.MODE_PRIVATE), FakeKeystore())
    private val server = RuleServer(account.id, phone.device, account.keyCheck, account.blockKey)
    private lateinit var db: DatabaseHelper

    @Before
    fun setUp() {
        resetSingleton()
        context.deleteDatabase(DatabaseHelper.DATABASE_NAME)
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/Berlin"))
        db = DatabaseHelper.getInstance(context)
        colotaKeys.saveSeed(account.seed)
        ColotaSync(db, colotaKeys).start(account.id, phone.device, account.keyCheck)
    }

    @After
    fun tearDown() {
        server.close()
        db.close()
        resetSingleton()
        TimeZone.setDefault(phoneZone)
    }

    @Test
    fun `days changed or sent after the backup go up again, a closed day and an edit included`() = runBlocking {
        val edited = save(day - 1, 600)
        save(day - 1, 1200)
        save(day, 600)
        sync(at(day, 3600))
        val backup = server.state()
        db.updateLocationNote(edited, "after the backup")
        save(day, 4000)
        sync(at(day, 5000))
        save(day + 1, 600)
        sync(at(day + 1, 3600))

        server.restoreBackup(backup)
        sync(at(day + 1, 7200))
        sync(at(day + 1, 7260))

        assertWhole(day - 1..day + 1)
        assertEquals("after the backup", server.points(day - 1).single { it.time == 600 }.note)
        for (closed in listOf(day - 1, day)) {
            assertEquals("one day block replaces what the backup held", 1, server.blocks(closed).size)
            assertEquals("one summary of the whole day", 1, server.summaries(closed).size)
        }
    }

    @Test
    fun `a restore between the phone's read and its uploads holds the day once, and the next pass frees it`() =
        runBlocking {
            for (offset in listOf(600L, 1200L)) {
                save(day, offset)
                sync(at(day, offset + 60))
            }
            val backup = server.state()
            save(day, 1800)
            sync(at(day, 1860))

            server.restoreAfterAccountRead = backup
            sync(at(day + 1, 3600))
            assertTrue("the day block names blocks the server no longer has", "overlap" in server.refusals())
            assertEquals(1, count("SELECT COUNT(*) FROM colota_days WHERE refused = 'overlap'"))

            sync(at(day + 1, 3660))
            sync(at(day + 1, 3720))

            assertEquals(server.points(day).map { at(day, it.time.toLong()) }.sorted(), timestamps(day))
            assertEquals(1, server.blocks(day).size)
            assertEquals(emptyList<String>(), server.wrongSummaries())
            assertEquals(0, count("SELECT COUNT(*) FROM colota_days WHERE refused IS NOT NULL"))
        }

    @Test
    fun `a point deleted on the phone after the backup stays on the server, which keeps what the phone lost`() =
        runBlocking {
            val deleted = save(day, 600)
            save(day, 1200)
            sync(at(day, 1260))
            val backup = server.state()
            db.deleteLocations(listOf(deleted))
            save(day, 1800)
            sync(at(day, 1860))

            server.restoreBackup(backup)
            sync(at(day, 1920))
            sync(at(day + 1, 3600))

            assertEquals(emptyList<String>(), server.refusals())
            assertEquals(emptyList<String>(), server.lost())
            assertEquals(listOf(600, 1200, 1800), server.points(day).map { it.time }.sorted())
        }

    @Test
    fun `a rate limit while comparing sends nothing and keeps the old ID, so the next pass compares again`() =
        runBlocking {
            save(day, 600)
            sync(at(day, 660))
            val backup = server.state()
            save(day, 1200)
            sync(at(day, 1260))

            server.restoreBackup(backup)
            server.readsLimited = true
            save(day, 1800)
            assertEquals(Answer.RateLimited(60), sync(at(day, 1860)))
            assertEquals("nothing goes up before the compare", 0, server.uploads())

            server.readsLimited = false
            sync(at(day, 1920))
            sync(at(day, 1980))
            assertWhole(day..day)
        }

    @Test
    fun `an ID the phone compared under reads no days again`() = runBlocking {
        save(day, 600)
        sync(at(day, 660))
        val reads = server.dayReads()

        save(day, 1200)
        sync(at(day, 1260))
        sync(at(day, 1320))

        assertEquals(reads, server.dayReads())
    }

    @Test
    fun `another phone's blocks of a day stay as they are`() = runBlocking {
        val other = account.Phone("b3RoZXItcGhvbmUtaWQ=")
        val imported = other.block(day - 3, 1).block!!
        server.add(imported)
        for (past in 0..3) save(day - past, 600)
        sync(at(day, 660))
        val backup = server.state()
        for (past in 0..3) save(day - past, 1200)
        sync(at(day, 1260))

        server.restoreBackup(backup)
        sync(at(day, 1320))
        sync(at(day, 1380))

        assertWhole(day - 3..day)
        assertTrue(server.blocks(day - 3).any { it.device == other.device })
    }

    @Test
    fun `a block that doesn't open holds only its own day, and the other days are compared and go up`() =
        runBlocking {
            val otherKey = ByteArray(32) { 7 }
            server.addUnreadable(account.Phone("b3RoZXItcGhvbmUtaWQ=").block(day - 1, 1, blockKey = otherKey).block!!, otherKey)
            for (d in listOf(day - 1, day)) save(d, 600)
            sync(at(day, 660))
            val backup = server.state()
            for (d in listOf(day - 1, day)) save(d, 1200)
            // Both days are over, so a day block replaced the blocks the backup holds.
            sync(at(day + 1, 3700))

            server.restoreBackup(backup)
            val thrown = runCatching { sync(at(day + 1, 3800)) }.exceptionOrNull()

            assertTrue("$thrown", thrown is HistoryMismatch)
            assertEquals(timestamps(day), server.points(day, phone.device).map { at(day, it.time.toLong()) }.sorted())
            assertEquals("the day of the block waits", listOf(600), server.points(day - 1, phone.device).map { it.time })
            val reads = server.dayReads()
            runCatching { sync(at(day + 1, 3860)) }
            assertTrue("the restore ID isn't kept, so the next pass compares again", server.dayReads() > reads)
        }

    /** One pass on a new [ColotaSync], as after a restart. */
    private suspend fun sync(now: Long) = withTimeout(30_000) {
        server.now = now
        ColotaSync(db, colotaKeys).sync(server.api) { now }
    }

    /** Every point the phone holds of [days] is on the server once, and nothing was refused or lost. */
    private fun assertWhole(days: IntRange) {
        assertEquals(emptyList<String>(), server.refusals())
        assertEquals(emptyList<String>(), server.lost())
        assertEquals(emptyList<String>(), server.wrongSummaries())
        for (d in days) {
            val times = server.points(d, phone.device).map { at(d, it.time.toLong()) }.sorted()
            assertEquals("day $d", timestamps(d), times)
        }
        assertEquals(0, count("SELECT COUNT(*) FROM colota_blocks WHERE state = 0"))
    }

    private fun save(day: Int, offset: Long) =
        db.saveLocation(latitude = 48.0, longitude = 11.5, timestamp = at(day, offset))

    private fun at(day: Int, offset: Long) = day * 86_400L + offset

    private fun timestamps(day: Int): List<Long> = db.readableDatabase.rawQuery(
        "SELECT timestamp FROM locations WHERE timestamp / 86400 = $day ORDER BY timestamp", null
    ).use { buildList { while (it.moveToNext()) add(it.getLong(0)) } }

    private fun count(sql: String) = db.readableDatabase.rawQuery(sql, null).use { it.moveToFirst(); it.getInt(0) }

    private fun resetSingleton() =
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
}
