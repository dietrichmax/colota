package com.Colota.colotaserver.tripedits

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.StoredList
import com.Colota.colotaserver.TestAccount
import com.Colota.colotaserver.blocks.TripEdits
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.format.ListEdit
import com.Colota.colotaserver.format.TripEdit
import com.Colota.colotaserver.format.TripEditList
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.keys.SeedKeys
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.colotaserver.takeover.HistoryRows
import com.Colota.data.DatabaseHelper
import com.Colota.data.DatabaseHelper.Companion.BOUNDARY_ACTION_MERGE
import com.Colota.data.DatabaseHelper.Companion.BOUNDARY_ACTION_SPLIT
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.Base64
import kotlin.random.Random

/** The account's trip edits against the phone's own: per boundary the edit made last counts, wherever it was made. */
@RunWith(RobolectricTestRunner::class)
class AccountTripEditsTest {

    private val seed = Random(1).nextBytes(32)
    private val blockKey = SeedKeys.block(seed)
    private val keyCheck = SeedKeys.keyCheck(seed)
    private val keys = mockk<ColotaKeys> {
        every { blockKey(any()) } answers { if (firstArg<ByteArray>().contentEquals(keyCheck)) blockKey else null }
    }
    private val day = 20_500
    private val now = System.currentTimeMillis() / 1000
    private var stored = StoredList(0, null)
    private val sent = mutableListOf<Pair<Long, List<ListEdit>>>()
    private var storeAnswer: Answer<Long> = Answer.Ok(8)
    private val named = mutableListOf<String?>()

    // Answers as the server does: no list while it is still the bytes the phone names by their hash.
    private val api = mockk<ColotaApi> {
        coEvery { tripEdits(any()) } answers {
            named += firstArg<String?>()
            val known = firstArg<String?>()
            Answer.Ok(stored.takeUnless { known != null && it.sealed?.let(ColotaObjects::hash) == known })
        }
        coEvery { storeTripEdits(any(), any()) } answers {
            sent += firstArg<Long>() to TripEditList.of(ColotaObjects.openTripEdits(secondArg(), blockKey))!!.edits
            storeAnswer.also { if (it is Answer.Ok) stored = StoredList(it.value, secondArg()) }
        }
    }
    private lateinit var db: DatabaseHelper
    private lateinit var sync: ColotaSync
    private lateinit var tripEdits: AccountTripEdits

    @Before
    fun setUp() {
        resetSingleton()
        db = DatabaseHelper.getInstance(ApplicationProvider.getApplicationContext())
        sync = ColotaSync(db, keys)
        val device = base64(Random(5).nextBytes(16))
        sync.start(base64(Random(4).nextBytes(16)), device, keyCheck)
        sync.registered(device)
        tripEdits = AccountTripEdits(db, keys)
    }

    @After
    fun tearDown() {
        db.close()
        resetSingleton()
    }

    @Test
    fun `nothing is read before the server took this phone as the recording one or without its key`() = runBlocking {
        db.writableDatabase.execSQL("UPDATE colota_state SET registered = 0")
        tripEdits.sync(api)
        db.writableDatabase.execSQL("UPDATE colota_state SET registered = 1")
        every { keys.blockKey(any()) } returns null
        tripEdits.sync(api)

        coVerify(exactly = 0) { api.tripEdits(any()) }
    }

    @Test
    fun `a split made in the browser becomes the phone's, its day seals again, and an undo made later there follows`() =
        runBlocking {
            save(100)
            save(1_300)
            sync.seal(noon())
            serve(ListEdit(time(100), time(1_300), BOUNDARY_ACTION_SPLIT, 1_700_000_000))

            tripEdits.sync(api)
            tripEdits.sync(api)

            assertEquals(listOf(Triple(time(100), time(1_300), BOUNDARY_ACTION_SPLIT)), db.getBoundaryOverrides())
            // Sealed again, the day's block carries the split, so its summary keeps both points for a year and a
            // server restore gets the edit back from the phone; a list unchanged since counts once.
            assertEquals(1, count("SELECT edits FROM colota_days WHERE day = $day AND dirty = 1"))

            // Stamped with the browser's time, so the browser's later undo still counts over it.
            serve(ListEdit(time(100), time(1_300), TripEditList.RULE, 1_700_000_060))
            tripEdits.sync(api)

            assertEquals(emptyList<Triple<Long, Long, Int>>(), db.getBoundaryOverrides())
            assertEquals(2, count("SELECT edits FROM colota_days"))
            assertEquals(emptyList<Pair<Long, List<ListEdit>>>(), sent)
        }

    @Test
    fun `a list nobody changed isn't sent again, and an edit made here meanwhile still goes into it`() = runBlocking {
        val split = ListEdit(time(100), time(200), BOUNDARY_ACTION_SPLIT, 1_700_000_000)
        serve(split)
        tripEdits.sync(api)
        val read = ColotaObjects.hash(stored.sealed!!)
        db.addBoundaryOverrides(listOf(Triple(time(100), time(200), BOUNDARY_ACTION_MERGE)))

        tripEdits.sync(api)
        tripEdits.sync(api)

        // The second pass got no list and stored the merge on the one it kept; the third names the list it stored.
        assertEquals(listOf(null, read, ColotaObjects.hash(stored.sealed!!)), named)
        assertEquals(listOf(7L to listOf(split.copy(action = BOUNDARY_ACTION_MERGE, at = created(time(100))))), sent)
    }

    @Test
    fun `an edit made here on a point from the account's history goes into the list, since no block here carries it`() =
        runBlocking {
            val account = TestAccount()
            val fromBlock = account.point(1_300).copy(edit = TripEdit(gap = 1_200, action = BOUNDARY_ACTION_SPLIT))
            HistoryRows.take(db.writableDatabase, day, listOf(account.point(100), fromBlock, account.point(2_500)), now)
            save(3_700)
            db.addBoundaryOverrides(
                listOf(
                    Triple(time(1_300), time(2_500), BOUNDARY_ACTION_SPLIT),
                    Triple(time(2_500), time(3_700), BOUNDARY_ACTION_SPLIT)
                )
            )

            tripEdits.sync(api)
            tripEdits.sync(api)

            // The split from the old phone's block stays with it, and the one before 3,700 rides on this phone's block.
            // Once in the list it isn't written again, nor is the block's, which a reader would skip.
            val split = ListEdit(time(1_300), time(2_500), BOUNDARY_ACTION_SPLIT, created(time(1_300)))
            assertEquals(listOf(0L to listOf(split)), sent)
        }

    @Test
    fun `the edit made last counts at each boundary, and only one the list holds goes into it`() = runBlocking {
        db.addBoundaryOverrides(
            listOf(
                Triple(time(100), time(200), BOUNDARY_ACTION_MERGE),
                Triple(time(300), time(400), BOUNDARY_ACTION_SPLIT),
                Triple(time(500), time(600), BOUNDARY_ACTION_SPLIT)
            )
        )
        val undone = ListEdit(time(100), time(200), TripEditList.RULE, now + 60)
        val older = ListEdit(time(300), time(400), BOUNDARY_ACTION_MERGE, 1_700_000_000)
        serve(undone, older)

        tripEdits.sync(api)

        // The browser's later undo leaves the boundary to the trip rule, the phone's later split stays.
        assertEquals(
            listOf(
                Triple(time(300), time(400), BOUNDARY_ACTION_SPLIT),
                Triple(time(500), time(600), BOUNDARY_ACTION_SPLIT)
            ),
            db.getBoundaryOverrides()
        )
        // The list doesn't hold the split at 500, so only the phone's blocks carry it.
        val madeAt = created(time(300))
        assertEquals(listOf(7L to listOf(undone, older.copy(action = BOUNDARY_ACTION_SPLIT, at = madeAt))), sent)
    }

    @Test
    fun `a list that doesn't open or isn't one is never written over and changes nothing`() = runBlocking {
        db.addBoundaryOverrides(listOf(Triple(time(100), time(200), BOUNDARY_ACTION_SPLIT)))
        val edits = """{"edits":[{"before":${time(100)},"after":${time(200)},"action":0,"at":1700000000}]}"""
        stored = StoredList(7, ColotaObjects.sealTripEdits(edits, Random(9).nextBytes(32)))
        tripEdits.sync(api)
        stored = StoredList(7, ColotaObjects.sealTripEdits("""{"places":[]}""", blockKey))
        tripEdits.sync(api)

        coVerify(exactly = 0) { api.storeTripEdits(any(), any()) }
        assertEquals(listOf(Triple(time(100), time(200), BOUNDARY_ACTION_SPLIT)), db.getBoundaryOverrides())
    }

    @Test
    fun `a list stored elsewhere meanwhile leaves the phone's edit for the next pass, on the list stored then`() =
        runBlocking {
            db.addBoundaryOverrides(listOf(Triple(time(100), time(200), BOUNDARY_ACTION_SPLIT)))
            val older = ListEdit(time(100), time(200), BOUNDARY_ACTION_MERGE, 1_700_000_000)
            serve(older)
            storeAnswer = Answer.Refused(409)
            tripEdits.sync(api)

            val other = ListEdit(time(300), time(400), BOUNDARY_ACTION_SPLIT, 1_700_000_100)
            serve(older, other, version = 9)
            storeAnswer = Answer.Ok(10)
            tripEdits.sync(api)

            val split = older.copy(action = BOUNDARY_ACTION_SPLIT, at = created(time(100)))
            assertEquals(listOf(7L, 9L), sent.map { it.first })
            assertEquals(setOf(other, split), sent.last().second.toSet())
        }

    @Test
    fun `a browser edit counts over one a takeover took from a block, which doesn't say when it was made`() =
        runBlocking {
            val point = TestAccount().point(1_300).copy(edit = TripEdit(gap = 1_200, action = BOUNDARY_ACTION_SPLIT))
            TripEdits.take(db.writableDatabase, day, listOf(point))
            serve(ListEdit(time(100), time(1_300), BOUNDARY_ACTION_MERGE, 1_700_000_000))

            tripEdits.sync(api)

            assertEquals(listOf(Triple(time(100), time(1_300), BOUNDARY_ACTION_MERGE)), db.getBoundaryOverrides())
            assertEquals(emptyList<Pair<Long, List<ListEdit>>>(), sent)
        }

    @Test
    fun `an edit on the phone counts over the browser's it replaces, also when the browser's clock runs ahead`() =
        runBlocking {
            val ahead = now + 600
            serve(ListEdit(time(100), time(200), BOUNDARY_ACTION_SPLIT, ahead))
            tripEdits.sync(api)
            db.addBoundaryOverrides(listOf(Triple(time(100), time(200), BOUNDARY_ACTION_MERGE)))

            tripEdits.sync(api)

            assertEquals(listOf(Triple(time(100), time(200), BOUNDARY_ACTION_MERGE)), db.getBoundaryOverrides())
            assertEquals(listOf(7L to listOf(ListEdit(time(100), time(200), BOUNDARY_ACTION_MERGE, ahead + 1))), sent)
        }

    private fun serve(vararg edits: ListEdit, version: Long = 7) {
        val list = TripEditList.of(null)!!.with(edits.toList())
        stored = StoredList(version, ColotaObjects.sealTripEdits(list.text(), blockKey))
    }

    private fun time(offset: Long) = day * 86_400L + offset

    private fun noon() = time(43_200)

    private fun save(offset: Long) = db.saveLocation(
        latitude = 48.0, longitude = 11.5, accuracy = 5.0, altitude = 520, speed = 1.0, bearing = 90.0,
        battery = 50, battery_status = 1, timestamp = time(offset)
    )

    private fun created(before: Long) = db.readableDatabase.rawQuery(
        "SELECT created_at FROM trip_boundary_overrides WHERE before_timestamp = ?", arrayOf("$before")
    ).use { it.moveToFirst(); it.getLong(0) }

    private fun count(sql: String) = db.readableDatabase.rawQuery(sql, null).use { it.moveToFirst(); it.getInt(0) }

    private fun resetSingleton() {
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
        ApplicationProvider.getApplicationContext<Context>().deleteDatabase(DatabaseHelper.DATABASE_NAME)
    }

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
}
