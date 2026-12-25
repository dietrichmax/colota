package com.Colota.colotaserver.takeover

import android.content.ContentValues
import android.content.Context
import android.security.keystore.UserNotAuthenticatedException
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.AccountInfo
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.DEVICE_ID
import com.Colota.colotaserver.DaysPage
import com.Colota.colotaserver.DeviceInfo
import com.Colota.colotaserver.StoredDay
import com.Colota.colotaserver.TestAccount
import com.Colota.colotaserver.TrashList
import com.Colota.colotaserver.UploadResult
import com.Colota.colotaserver.format.BlockPoint
import com.Colota.colotaserver.format.TripEdit
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.keys.PasswordKeys
import com.Colota.colotaserver.keys.SeedKeys
import com.Colota.colotaserver.pairing.ColotaPairing
import com.Colota.colotaserver.storedTrash
import com.Colota.colotaserver.sync.ColotaState
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.colotaserver.trashedDays
import com.Colota.data.DatabaseHelper
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File
import java.time.LocalDate
import java.util.Base64
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import kotlin.random.Random

/** The server is played by a mock; every block and wrapped seed in it is really sealed. */
@RunWith(RobolectricTestRunner::class)
class ColotaRestoreTest {

    private class FakeKeystore : ColotaKeys.Keystore {
        val keys = mutableMapOf<String, SecretKey>()
        var unlocked = true

        override fun key(alias: String): SecretKey? {
            if (alias == ColotaKeys.ACCOUNT_ALIAS && !unlocked) throw UserNotAuthenticatedException()
            return keys[alias]
        }

        override fun create(alias: String, needsUnlock: Boolean): SecretKey {
            if (needsUnlock && !unlocked) throw UserNotAuthenticatedException()
            return KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }
        }

        override fun delete(alias: String) {
            keys.remove(alias)
        }
    }

    private val testAccount = TestAccount()
    private val seed = testAccount.seed
    private val account = testAccount.id
    private val old = testAccount.Phone()
    private val day = 20787

    private val keystore = FakeKeystore()
    private val keys = ColotaKeys(
        ApplicationProvider.getApplicationContext<Context>()
            .getSharedPreferences("colota_restore_test", Context.MODE_PRIVATE),
        keystore
    )
    private val stored =
        mutableMapOf(KEY_COLOTA_SERVER_URL to "https://colota.example", KEY_COLOTA_DEVICE_TOKEN to "token")
    private val storage = mockk<SecureStorageHelper> {
        every { getString(any(), any()) } answers { stored[firstArg()] ?: secondArg() }
    }
    private val api = mockk<ColotaApi>()
    private lateinit var db: DatabaseHelper
    private lateinit var sync: ColotaSync
    private lateinit var restore: ColotaRestore
    private val switches = mutableListOf<Pair<ByteArray, String>>()

    @Before
    fun setUp() {
        resetSingleton()
        db = DatabaseHelper.getInstance(ApplicationProvider.getApplicationContext())
        sync = ColotaSync(db, keys)
        restore = ColotaRestore(storage, keys, sync, { _, _ -> api }, now = { 1_800_000_000L })
        coEvery { api.device() } returns Answer.Ok(DeviceInfo(DEVICE_ID, EMAIL, account, 1))
        coEvery { api.wrappedKey(any()) } returns Answer.Ok(wrapped)
        coEvery { api.eachDay(any(), any(), any(), any()) } coAnswers { callOriginal() }
        switchAnswers(Answer.Ok(Unit))
    }

    @After
    fun tearDown() {
        db.close()
        resetSingleton()
    }

    @Test
    fun `the words and the password take over the account with a new phone ID and read its history`() = runBlocking {
        serve(StoredDay(day, listOf(old.block(day, 0), old.block(day, 3600))))

        assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))

        val (login, device) = switches.single()
        assertArrayEquals("The server checks the password with its login key", passwordKeys.login, login)
        assertEquals(16, Base64.getDecoder().decode(device).size)
        val state = sync.account()!!
        assertEquals(account to device, state.account to state.device)
        assertTrue(state.registered && state.takeover == ColotaState.TAKEN_OVER)
        assertArrayEquals(seed, keys.seed())
        assertEquals(2, count("SELECT COUNT(*) FROM colota_history"))
        coVerify(exactly = 0) { api.wrappedKey(any()) }
    }

    @Test
    fun `the password alone takes over with the seed the server holds wrapped`() = runBlocking {
        serve()

        assertEquals(Answer.Ok(Unit), restore.restore(null, PASSWORD))

        assertArrayEquals(passwordKeys.login, switches.single().first)
        coVerify(exactly = 1) { api.wrappedKey(any()) }
        assertArrayEquals(seed, keys.seed())
        assertTrue(sync.account()!!.ready)
    }

    @Test
    fun `a seed that isn't the account's is refused before it is kept or the phone switches`() {
        serve()
        val other = Random(9).nextBytes(SeedKeys.SEED_BYTES)
        val anotherPassword =
            PasswordKeys.derive("Another password", EMAIL).wrap(seed, Base64.getDecoder().decode(account))
        val anotherAccount = passwordKeys.wrap(seed, Random(10).nextBytes(16))
        val anotherSeed = passwordKeys.wrap(other, Base64.getDecoder().decode(account))

        assertThrows(WrongSeed::class.java) { runBlocking { restore.restore(other, PASSWORD) } }
        for (wrappedKey in listOf(anotherPassword, anotherAccount, anotherSeed)) {
            coEvery { api.wrappedKey(any()) } returns Answer.Ok(wrappedKey)
            assertThrows(WrongSeed::class.java) { runBlocking { restore.restore(null, PASSWORD) } }
        }

        assertNull(keys.seed())
        assertNull(sync.account())
        assertEquals(emptyList<Pair<ByteArray, String>>(), switches)
    }

    @Test
    fun `a wrong password or an account without a wrapped seed is the server's answer, and nothing is kept`() =
        runBlocking {
            serve()
            for (status in listOf(403, 404)) {
                coEvery { api.wrappedKey(any()) } returns Answer.Refused(status)
                assertEquals(Answer.Refused(status), restore.restore(null, PASSWORD))
            }
            assertNull(keys.seed())
            assertNull(sync.account())
        }

    @Test
    fun `a switch whose answer got lost goes again with the same phone ID, which the server answers as done`() =
        runBlocking {
            serve()
            switchAnswers(Answer.Retry(0))
            assertEquals(Answer.Retry(0), restore.restore(seed.copyOf(), PASSWORD))
            assertTrue(sync.account()!!.switchPending)

            switchAnswers(Answer.Ok(Unit))
            assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))

            assertEquals(switches[0].second, switches[1].second)
            assertTrue(sync.account()!!.ready)
        }

    @Test
    fun `while the switch is pending sync sends nothing and shows no status, since the server refuses this phone`() =
        runBlocking {
            serve()
            switchAnswers(Answer.Refused(409))
            record(day * 86_400L + 100)

            assertEquals(Answer.Refused(409), restore.restore(seed.copyOf(), PASSWORD))

            val uploads = mockk<ColotaApi>()
            assertEquals(Answer.Ok(Unit), sync.sync(uploads))
            assertEquals(0, sync.seal(day * 86_400L + 43_200))
            assertNull(sync.status())
            assertFalse(ColotaPairing(storage, keys, sync) { _, _ -> api }.hasAccount())
        }

    @Test
    fun `a read that stops after the switch goes on with the next try, and the points it took stay once`() =
        runBlocking {
            val first = StoredDay(day, listOf(old.block(day, 0)))
            val second = StoredDay(day + 1, listOf(old.block(day + 1, 0)))
            serve(first, second)
            coEvery { api.days(day, day + 1, true) } returns Answer.Ok(DaysPage(listOf(first), day + 1))
            coEvery { api.days(day + 1, day + 1, true) } returns Answer.Retry(503)

            // The account records here once switched, so the read goes on in the background.
            assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))
            assertTrue(sync.account()!!.let { it.registered && it.takeover == ColotaState.TAKING_OVER })

            coEvery { api.days(day + 1, day + 1, true) } returns Answer.Ok(DaysPage(listOf(second), null))
            assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))

            assertEquals("No second switch", 1, switches.size)
            assertEquals(2, count("SELECT COUNT(*) FROM colota_history"))
            assertEquals(ColotaState.TAKEN_OVER, sync.account()!!.takeover)
        }

    @Test
    fun `a read that stops is finished by the next sync, which then sends only what the phone recorded since`() =
        runBlocking {
            record(day * 86_400L + 100)
            serve(StoredDay(day, listOf(old.block(day, 0))))
            coEvery { api.days(day, day, true) } returns Answer.Retry(503)
            assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))
            record(day * 86_400L + 200)

            val date = LocalDate.ofEpochDay(day.toLong())
            val due = storedTrash(testAccount.blockKey, "entry", trashedDays(date), 0, due = true)
            // The strict mock takes no delete and no end of the entry.
            coEvery { api.trash(any()) } returns Answer.Ok(TrashList(null, listOf(due)))
            assertEquals("No purge while the history is read", Answer.Ok(Unit), sync.syncTrash(api))

            serve(StoredDay(day, listOf(old.block(day, 0))))
            coEvery { api.upload(any()) } answers { Answer.Ok(firstArg<List<ByteArray>>().map { UploadResult.STORED }) }
            assertEquals(Answer.Ok(Unit), sync.sync(api) { day * 86_400L + 43_200 })

            assertEquals(ColotaState.TAKEN_OVER, sync.account()!!.takeover)
            assertEquals(1, count("SELECT COUNT(*) FROM colota_history"))
            assertEquals(1, count("SELECT SUM(count) FROM colota_blocks WHERE kind != 'summary'"))
        }

    @Test
    fun `a read that stops goes on from the last day it took, and a point the trash hid meanwhile isn't taken twice`() =
        runBlocking {
            val days = (0..2).map { StoredDay(day + it, listOf(old.block(day + it, 0))) }
            serve(*days.toTypedArray())
            coEvery { api.days(day, day + 2, true) } returns Answer.Ok(DaysPage(days.take(2), day + 2))
            coEvery { api.days(day + 2, day + 2, true) } returns Answer.Retry(503)
            assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))
            val second = LocalDate.ofEpochDay(day + 1L)
            sync.trash.apply(listOf(storedTrash(testAccount.blockKey, "entry", trashedDays(second), 1_900_000_000L)))
            assertEquals(1, count("SELECT COUNT(*) FROM colota_trash"))

            coEvery { api.days(day + 1, day + 2, true) } returns Answer.Ok(DaysPage(days.drop(1), null))
            assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))

            coVerify(exactly = 1) { api.days(day, any(), true) }
            assertEquals(2, count("SELECT COUNT(*) FROM locations"))
            assertEquals(1, count("SELECT COUNT(*) FROM colota_trash"))
            assertEquals(3, count("SELECT COUNT(*) FROM colota_history"))
        }

    @Test
    fun `a phone that unpairs during the read keeps none of the history it was reading`() = runBlocking {
        val page = DaysPage(listOf(StoredDay(day, listOf(old.block(day, 0)))), null)
        serve(page.days.single())
        coEvery { api.days(day, day, true) } answers { sync.forget(); Answer.Ok(page) }

        restore.restore(seed.copyOf(), PASSWORD)

        assertEquals(0, count("SELECT COUNT(*) FROM locations"))
        assertEquals(0, count("SELECT COUNT(*) FROM colota_history"))
    }

    @Test
    fun `blocks the account's key doesn't open are never taken, while the phone's own points still go up`() =
        runBlocking {
            val stranger = TestAccount(Random(11).nextBytes(SeedKeys.SEED_BYTES))
            serve(StoredDay(day, listOf(old.block(day, 0, blockKey = stranger.blockKey))))
            assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))
            record(day * 86_400L + 200)
            coEvery { api.upload(any()) } answers { Answer.Ok(firstArg<List<ByteArray>>().map { UploadResult.STORED }) }

            assertThrows(HistoryMismatch::class.java) { runBlocking { sync.sync(api) { day * 86_400L + 43_200 } } }

            assertEquals("Only the phone's own point", 1, count("SELECT COUNT(*) FROM locations"))
            assertEquals(ColotaState.TAKING_OVER, sync.account()!!.takeover)
            coVerify(exactly = 1) { api.upload(any()) }
        }

    @Test
    fun `the history read leaves this phone's own blocks to it, which it uploaded while the read was stopped`() =
        runBlocking {
            coEvery { api.account() } returns Answer.Ok(AccountInfo(account, testAccount.keyCheck, day, day, true, "r1"))
            coEvery { api.days(day, day, true) } answers {
                val mine = testAccount.Phone(sync.account()!!.device).block(day, 60)
                Answer.Ok(DaysPage(listOf(StoredDay(day, listOf(old.block(day, 0), mine))), null))
            }

            assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))

            assertEquals(listOf("0"), rows("SELECT timestamp - $day * 86400 FROM locations"))
        }

    @Test
    fun `points recorded while a takeover is retried go up, those held before it began never do`() =
        runBlocking {
            record(day * 86_400L + 100)
            record(day * 86_400L + 200)
            serve()
            switchAnswers(Answer.Retry(0))
            restore.restore(seed.copyOf(), PASSWORD)
            record(day * 86_400L + 300)
            switchAnswers(Answer.Ok(Unit))

            assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))
            sync.seal(day * 86_400L + 43_200)

            assertEquals(1, count("SELECT SUM(count) FROM colota_blocks WHERE kind != 'summary'"))
            // Upload numbers start at 1 with the first point sent, so the server doesn't learn how many came before.
            assertEquals(2, count("SELECT upload_base FROM colota_days"))
        }

    @Test
    fun `points recorded while the history is read go up after the switch`() = runBlocking {
        record(day * 86_400L + 100)
        val page = DaysPage(listOf(StoredDay(day, listOf(old.block(day, 0)))), null)
        serve(page.days.single())
        coEvery { api.days(day, day, true) } answers { record(day * 86_400L + 200); Answer.Ok(page) }

        assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))
        sync.seal(day * 86_400L + 43_200)

        assertEquals(1, count("SELECT SUM(count) FROM colota_blocks WHERE kind != 'summary'"))
    }

    @Test
    fun `a backup restored during a takeover stops it, so the archive's points never reach the account`() {
        coEvery { api.account() } answers {
            val context = ApplicationProvider.getApplicationContext<Context>()
            val archive = File(context.cacheDir, "restored.db")
            context.getDatabasePath(DatabaseHelper.DATABASE_NAME).copyTo(archive, overwrite = true)
            DatabaseHelper.replaceLiveDatabase(context, archive)
            Answer.Ok(AccountInfo(account, testAccount.keyCheck, null, null, true, "r1"))
        }

        assertThrows(IllegalStateException::class.java) { runBlocking { restore.restore(seed.copyOf(), PASSWORD) } }
        assertEquals(emptyList<Pair<ByteArray, String>>(), switches)
    }

    @Test
    fun `bulk deletes keep the points held before a takeover, since no server has them`() = runBlocking {
        val before = record(day * 86_400L + 100)
        serve()
        assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))
        record(day * 86_400L + 200)
        sync.seal(day * 86_400L + 43_200)
        db.writableDatabase.execSQL("UPDATE colota_blocks SET state = 1")

        db.updateLocationNote(before, "Lunch")

        assertEquals(DatabaseHelper.NotBackedUp(points = 1, days = 1), db.countNotBackedUp(Long.MAX_VALUE))
        assertEquals(1, db.deleteOlderThan(0))
        assertEquals(before.toInt(), count("SELECT id FROM locations"))
        assertEquals(1, count("SELECT COUNT(*) FROM locations"))
    }

    @Test
    fun `the history lands on the phone column by column, unknowns empty and a point without a valid position left out`() =
        runBlocking {
            val unknown = BlockPoint.UNKNOWN
            val points = listOf(
                testAccount.point(60, note = "Lunch"),
                testAccount.point(120).copy(lat = unknown),
                testAccount.point(121).copy(lon = unknown),
                testAccount.point(122).copy(lat = 900_000_001),
                testAccount.point(123).copy(lon = -1_800_000_001),
                testAccount.point(180).copy(
                    accuracy = unknown, altitude = unknown, speed = unknown, bearing = unknown, battery = unknown,
                    batteryStatus = unknown
                )
            )
            serve(StoredDay(day, listOf(old.block(day, 60, points))))

            assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))

            val start = day * 86_400L
            assertEquals(
                listOf(
                    "48.1371234|11.5754321|5|520|12.34|90.5|80|2|${start + 60}|Lunch|Europe/Berlin|1",
                    "48.1371234|11.5754321|||||||${start + 180}||Europe/Berlin|1"
                ),
                rows(
                    "SELECT CAST(latitude AS TEXT), CAST(longitude AS TEXT), accuracy, altitude, CAST(speed AS TEXT), " +
                        "CAST(bearing AS TEXT), battery, battery_status, timestamp, note, time_zone, sent " +
                        "FROM locations ORDER BY timestamp"
                )
            )
            assertEquals(0, count("SELECT COUNT(*) FROM queue"))
        }

    @Test
    fun `the history's trip edits come with it, so the new phone shows the old phone's trips, its own edits kept`() =
        runBlocking {
            val start = day * 86_400L
            db.addBoundaryOverrides(listOf(Triple(start + 120, start + 180, DatabaseHelper.BOUNDARY_ACTION_MERGE)))
            val points = listOf(
                testAccount.point(60),
                testAccount.point(120).copy(edit = TripEdit(gap = 60, action = DatabaseHelper.BOUNDARY_ACTION_SPLIT)),
                testAccount.point(180).copy(edit = TripEdit(gap = 60, action = DatabaseHelper.BOUNDARY_ACTION_SPLIT))
            )
            serve(StoredDay(day, listOf(old.block(day, 60, points))))

            assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))

            assertEquals(
                listOf(
                    Triple(start + 60, start + 120, DatabaseHelper.BOUNDARY_ACTION_SPLIT),
                    Triple(start + 120, start + 180, DatabaseHelper.BOUNDARY_ACTION_MERGE)
                ),
                db.getBoundaryOverrides()
            )
        }

    @Test
    fun `the history taken over is never sent, only what the phone records after it`() = runBlocking {
        serve(StoredDay(day, listOf(old.block(day, 60))))
        assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))
        record(day * 86_400L + 200)

        sync.seal(day * 86_400L + 43_200)

        assertEquals(1, count("SELECT SUM(count) FROM colota_blocks WHERE kind != 'summary'"))
        assertEquals(2, count("SELECT COUNT(*) FROM locations"))
    }

    @Test
    fun `a point the phone holds at that second and position is not taken again, another position at that second is`() =
        runBlocking {
            record(day * 86_400L + 60)
            val held = testAccount.point(60).copy(lat = 481_000_000, lon = 115_000_000)
            val points = listOf(held, testAccount.point(60), testAccount.point(120))
            serve(StoredDay(day, listOf(old.block(day, 60, points))))

            assertEquals(Answer.Ok(Unit), restore.restore(seed.copyOf(), PASSWORD))

            val seconds = rows("SELECT timestamp - $day * 86400 FROM locations ORDER BY timestamp")
            assertEquals(listOf("60", "60", "120"), seconds)
            assertEquals(2, count("SELECT COUNT(*) FROM colota_history"))
        }

    @Test
    fun `an account without keys answers 404, so the screen offers to create one instead`() = runBlocking {
        coEvery { api.device() } returns Answer.Ok(DeviceInfo(DEVICE_ID, EMAIL, null, 1))

        assertEquals(Answer.Refused(404), restore.restore(seed.copyOf(), PASSWORD))
        assertEquals(emptyList<Pair<ByteArray, String>>(), switches)
    }

    @Test
    fun `without a fresh unlock the phone doesn't switch, since it couldn't keep the seed to record with`() {
        serve()
        keystore.unlocked = false

        assertThrows(UserNotAuthenticatedException::class.java) {
            runBlocking { restore.restore(seed.copyOf(), PASSWORD) }
        }

        assertEquals(emptyList<Pair<ByteArray, String>>(), switches)
        assertNull(sync.account())
    }

    @Test
    fun `a phone with an account of its own can't restore over it`() {
        sync.start(account, old.device, testAccount.keyCheck)

        assertThrows(IllegalStateException::class.java) { runBlocking { restore.restore(seed.copyOf(), PASSWORD) } }
        assertNull(keys.seed())
    }

    @Test
    fun `an unpaired phone keeps no seed from a restore, so unpairing really took it away`() {
        stored.remove(KEY_COLOTA_DEVICE_TOKEN)

        assertThrows(IllegalStateException::class.java) { runBlocking { restore.restore(seed.copyOf(), PASSWORD) } }
        assertNull(keys.seed())
        coVerify(exactly = 0) { api.device() }
    }

    /** Answers the account with these days, all on one page. */
    private fun serve(vararg days: StoredDay) {
        val first = days.minOfOrNull { it.day }
        val last = days.maxOfOrNull { it.day }
        coEvery { api.account() } returns Answer.Ok(AccountInfo(account, testAccount.keyCheck, first, last, true, "r1"))
        if (first != null && last != null) {
            coEvery { api.days(first, last, true) } returns Answer.Ok(DaysPage(days.toList(), null))
        }
    }

    private fun switchAnswers(answer: Answer<Unit>) {
        // Restore wipes the login key once done, so it is copied as sent.
        coEvery { api.switchPhone(any(), any()) } answers {
            switches += firstArg<ByteArray>().copyOf() to secondArg<String>()
            answer
        }
    }

    private fun record(timestamp: Long): Long {
        val values = ContentValues().apply {
            put("latitude", 48.1)
            put("longitude", 11.5)
            put("timestamp", timestamp)
            put("created_at", timestamp * 1000)
        }
        return db.writableDatabase.insertOrThrow(DatabaseHelper.TABLE_LOCATIONS, null, values)
    }

    private fun rows(sql: String): List<String> = db.readableDatabase.rawQuery(sql, null).use { cursor ->
        buildList {
            while (cursor.moveToNext()) {
                add((0 until cursor.columnCount).joinToString("|") { cursor.getString(it).orEmpty() })
            }
        }
    }

    private fun count(sql: String) = db.readableDatabase.rawQuery(sql, null).use { it.moveToFirst(); it.getInt(0) }

    private fun resetSingleton() {
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
        ApplicationProvider.getApplicationContext<Context>().deleteDatabase(DatabaseHelper.DATABASE_NAME)
    }

    private companion object {
        const val EMAIL = "anna@example.com"
        const val PASSWORD = "Lindwurm am Viktualienmarkt"
        // Argon2 takes a second, so every test shares one run.
        val passwordKeys by lazy { PasswordKeys.derive(PASSWORD, EMAIL) }
        val wrapped by lazy {
            val account = TestAccount()
            passwordKeys.wrap(account.seed, Base64.getDecoder().decode(account.id))
        }
    }
}
