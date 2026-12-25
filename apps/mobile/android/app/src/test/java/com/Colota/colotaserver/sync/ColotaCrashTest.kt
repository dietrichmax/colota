package com.Colota.colotaserver.sync

import android.content.Context
import android.database.sqlite.SQLiteException
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.RuleServer
import com.Colota.colotaserver.TestAccount
import com.Colota.colotaserver.format.BlockHeader
import com.Colota.colotaserver.keys.ColotaKeys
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
import java.io.File
import java.util.TimeZone
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/** The phone's side of the crash tests, against [RuleServer], which keeps the server's upload rules. */
@RunWith(RobolectricTestRunner::class)
class ColotaCrashTest {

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
    private val dayOver = (day + 1) * 86_400L + 3_600
    private val phoneZone = TimeZone.getDefault()
    private val account = TestAccount()
    private val phone = account.Phone()
    private val colotaKeys =
        ColotaKeys(context.getSharedPreferences("colota_crash_test", Context.MODE_PRIVATE), FakeKeystore())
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

    // The last stretch of a day: the single that completes a combine, one more, the day block and a late point.
    private val steps: List<Pair<List<Long>, Long>> = listOf(
        listOf(offset(119)) to at(offset(119) + 1),
        listOf(offset(120)) to at(offset(120) + 1),
        emptyList<Long>() to dayOver,
        listOf(86_399L) to dayOver + 3_600
    )

    private fun offset(single: Int) = 3_600L + 60 * single

    private fun at(offset: Long) = day * 86_400L + offset

    @Test
    fun `a pass killed between any two of its writes loses nothing and the next pass finishes the day`() {
        val start = prepare()
        for (crashAt in 1..baseline(start)) {
            assertTrue("write $crashAt was never killed", run(start, crashAt = crashAt).killed)
            assertWhole("killed at write $crashAt")
        }
    }

    @Test
    fun `an answer lost after the server stored is sent again, and the server takes it as stored`() {
        val start = prepare()
        baseline(start)
        for (lost in 1..server.uploads()) {
            run(start, loseAnswerOf = lost)
            assertWhole("answer $lost lost")
        }
    }

    @Test
    fun `a compare after a server restore killed between any two of its writes loses nothing`() {
        val start = runBlocking {
            for (single in 0 until 60) syncPoint(offset(single))
            val backup = server.state()
            // Past 120 singles the phone combines them, so the restored singles are blocks it no longer knows.
            for (single in 60 until 130) syncPoint(offset(single))
            server.restoreBackup(backup)
            Start(copyOfDatabase(), server.state())
        }
        val writes = run(start).writes
        assertWhole("no fault")
        for (crashAt in 1..writes) {
            assertTrue("write $crashAt was never killed", run(start, crashAt = crashAt).killed)
            assertWhole("killed at write $crashAt")
        }
    }

    @Test
    fun `an old copy of the database put back from outside the app holds its day, and the server keeps every point`() =
        runBlocking {
            for (single in 0 until 3) syncPoint(offset(single))
            val old = copyOfDatabase()
            for (single in 3 until 5) syncPoint(offset(single))
            val held = server.points(day)

            putBack(old)
            syncPoint(offset(5))
            save(86_400 + 60)
            sync(at(86_400 + 61))

            assertEquals(listOf("overlap"), server.refusals())
            assertTrue(server.points(day).containsAll(held))
            assertEquals(1, server.points(day + 1).size)
            assertEquals(
                "Every point of the held day stays out of a bulk delete, the one the server lacks included",
                DatabaseHelper.NotBackedUp(4, 1), db.countNotBackedUp(dayOver)
            )
        }

    private class Start(val database: ByteArray, val server: RuleServer.State)

    private class Run(val writes: Int, val killed: Boolean)

    /** 119 single blocks the server holds, one short of a combine. */
    private fun prepare(): Start = runBlocking {
        for (single in 0 until 119) syncPoint(offset(single))
        assertEquals(emptyList<String>(), server.refusals())
        assertEquals(119, server.blocks(day).size)
        Start(copyOfDatabase(), server.state())
    }

    /** The steps' writes without a fault, once they are shown to combine 120 singles and replace a day block. */
    private fun baseline(start: Start): Int {
        val writes = run(start).writes
        assertWhole("no fault")
        assertTrue(BlockHeader.SYNC to 120 in server.stored())
        val dayBlocks = server.stored().filter { it.first == BlockHeader.DAY }
        assertEquals(listOf(BlockHeader.DAY to 2, BlockHeader.DAY to 1), dayBlocks)
        return writes
    }

    /** Runs [steps] from [start], killing a pass at write [crashAt] and losing upload [loseAnswerOf], then settles. */
    private fun run(start: Start, crashAt: Int = 0, loseAnswerOf: Int = 0): Run = runBlocking {
        putBack(start.database)
        server.restore(start.server)
        server.loseAnswerOf = loseAnswerOf
        armCrash(crashAt)
        var killed = false
        for ((points, now) in steps) {
            for (offset in points) save(offset)
            try {
                sync(now)
            } catch (e: SQLiteException) {
                if (e.message?.contains("killed") != true) throw e
                killed = true
                // A dead process takes the connection's triggers with it.
                disarm()
                sync(now)
            }
        }
        // Temp tables live on the write connection only, which a read gets inside a transaction.
        val writes = db.writableDatabase.run {
            inTransaction { rawQuery("SELECT n FROM temp.crash", null).use { it.moveToFirst(); it.getInt(0) } }
        }
        disarm()
        sync(dayOver + 7_200)
        Run(writes, killed)
    }

    private fun save(offset: Long) = db.saveLocation(latitude = 48.0, longitude = 11.5, timestamp = at(offset))

    private suspend fun syncPoint(offset: Long) {
        save(offset)
        sync(at(offset + 1))
    }

    /** A new [ColotaSync] each time, as after a restart, so nothing but the database carries over. */
    private suspend fun sync(now: Long) = withTimeout(30_000) {
        server.now = now
        ColotaSync(db, colotaKeys).sync(server.api) { now }
    }

    private fun assertWhole(case: String) {
        assertEquals(case, emptyList<String>(), server.refusals())
        assertEquals(case, emptyList<String>(), server.lost())
        val times = server.points(day).map { at(it.time.toLong()) }.sorted()
        assertEquals(case, timestamps(), times)
        assertEquals(case, 1, server.blocks(day).size)
        assertEquals(case, 1, server.summaries(day).size)
        assertEquals(case, emptyList<String>(), server.wrongSummaries())
        assertEquals(case, 0, count("SELECT COUNT(*) FROM colota_blocks WHERE state = 0"))
    }

    /** Throws inside the [crashAt]th insert, update or delete on a Colota table, which rolls its transaction back. */
    private fun armCrash(crashAt: Int) = db.writableDatabase.run {
        execSQL("DROP TABLE IF EXISTS temp.crash")
        execSQL("CREATE TEMP TABLE crash (at INTEGER, n INTEGER)")
        execSQL("INSERT INTO temp.crash VALUES ($crashAt, 0)")
        with(ColotaTables) {
            for (table in listOf(STATE, DAYS, BLOCKS, HISTORY)) {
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

    /** The database file as a restore from outside the app would put it back. */
    private fun copyOfDatabase(): ByteArray {
        db.close()
        val file = context.getDatabasePath(DatabaseHelper.DATABASE_NAME)
        val wal = File(file.path + "-wal")
        assertTrue("Closing left writes in the WAL", !wal.exists() || wal.length() == 0L)
        return file.readBytes().also { reopen() }
    }

    private fun putBack(database: ByteArray) {
        db.close()
        val file = context.getDatabasePath(DatabaseHelper.DATABASE_NAME)
        for (suffix in listOf("-wal", "-shm")) File(file.path + suffix).delete()
        file.writeBytes(database)
        reopen()
    }

    private fun reopen() {
        resetSingleton()
        db = DatabaseHelper.getInstance(context)
    }

    private fun timestamps(): List<Long> = db.readableDatabase
        .rawQuery("SELECT timestamp FROM locations WHERE timestamp / 86400 = $day ORDER BY timestamp", null)
        .use { buildList { while (it.moveToNext()) add(it.getLong(0)) } }

    private fun count(sql: String) = db.readableDatabase.rawQuery(sql, null).use { it.moveToFirst(); it.getInt(0) }

    private fun resetSingleton() =
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
}
