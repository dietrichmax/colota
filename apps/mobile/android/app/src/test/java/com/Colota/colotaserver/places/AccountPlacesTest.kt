package com.Colota.colotaserver.places

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.StoredPlaces
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.keys.SeedKeys
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.data.DatabaseHelper
import com.Colota.data.replacePlaces
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.Base64
import kotlin.random.Random

/** The places list only the recording phone writes: what it reads, what it sends and when it waits for JS to merge. */
@RunWith(RobolectricTestRunner::class)
class AccountPlacesTest {

    private val seed = Random(1).nextBytes(32)
    private val blockKey = SeedKeys.block(seed)
    private val keyCheck = SeedKeys.keyCheck(seed)
    private val keys = mockk<ColotaKeys> {
        every { blockKey(any()) } answers { if (firstArg<ByteArray>().contentEquals(keyCheck)) blockKey else null }
    }
    private val device = base64(Random(5).nextBytes(16))
    private val home = """{"places":[{"id":"gRk0pXmpKidRqRNGR-MHdw","name":"Home"}]}"""
    private val work = """{"places":[{"id":"gRk0pXmpKidRqRNGR-MHdw","name":"Work"}]}"""
    private val sent = mutableListOf<Pair<Long, String?>>()
    private var storeAnswer: Answer<Long> = Answer.Ok(1)
    private var whileStoring: () -> Unit = {}
    private val api = mockk<ColotaApi> {
        coEvery { storePlaces(any(), any()) } answers {
            sent += firstArg<Long>() to ColotaObjects.openPlaces(secondArg(), blockKey)
            whileStoring()
            storeAnswer
        }
    }
    private lateinit var db: DatabaseHelper
    private lateinit var sync: ColotaSync
    private lateinit var places: AccountPlaces

    @Before
    fun setUp() {
        resetSingleton()
        db = DatabaseHelper.getInstance(ApplicationProvider.getApplicationContext())
        sync = ColotaSync(db, keys)
        sync.start(base64(Random(4).nextBytes(16)), device, keyCheck)
        sync.registered(device)
        places = AccountPlaces(db, keys)
    }

    @After
    fun tearDown() {
        db.close()
        resetSingleton()
    }

    @Test
    fun `nothing is read or sent before the server took this phone as the recording one or without its key`() =
        runBlocking {
            db.replacePlaces(null, home)
            db.writableDatabase.execSQL("UPDATE colota_state SET registered = 0")
            assertNull("Only the recording phone may write the list", places.pull(api))
            assertNull(places.store(api, 0, home))
            places.push(api)

            db.writableDatabase.execSQL("UPDATE colota_state SET registered = 1")
            every { keys.blockKey(any()) } returns null
            assertNull("A list sealed with other keys would lock the browser out", places.pull(api))
            places.push(api)
            coVerify(exactly = 0) { api.places() }
            coVerify(exactly = 0) { api.storePlaces(any(), any()) }
        }

    @Test
    fun `the server's list opens beside the synced one, none before its first write`() = runBlocking {
        coEvery { api.places() } returns Answer.Ok(StoredPlaces(0, null))
        val none = (places.pull(api) as Answer.Ok).value
        assertEquals(0L to null, none.version to none.list)
        assertEquals(0L to null, none.synced.version to none.synced.list)

        places.keep(4, home)
        coEvery { api.places() } returns Answer.Ok(StoredPlaces(5, ColotaObjects.sealPlaces(work, blockKey)))
        val pulled = (places.pull(api) as Answer.Ok).value
        assertEquals(5L to work, pulled.version to pulled.list)
        assertEquals(4L to home, pulled.synced.version to pulled.synced.list)

        coEvery { api.places() } returns Answer.RateLimited(30)
        assertEquals(Answer.RateLimited(30), places.pull(api))
    }

    @Test
    fun `the synced list is read before the server's, so it is never newer than the list it goes with`() = runBlocking {
        places.keep(3, home)
        coEvery { api.places() } answers {
            places.keep(5, work)
            Answer.Ok(StoredPlaces(4, ColotaObjects.sealPlaces(home, blockKey)))
        }
        val pulled = (places.pull(api) as Answer.Ok).value
        assertEquals(4L to 3L, pulled.version to pulled.synced.version)
    }

    @Test
    fun `a list the account's key doesn't open is never handed on, so nothing writes over it`() {
        val foreign = ColotaObjects.sealPlaces(home, Random(9).nextBytes(32))
        coEvery { api.places() } returns Answer.Ok(StoredPlaces(2, foreign))
        assertThrows(UnreadablePlaces::class.java) { runBlocking { places.pull(api) } }
    }

    @Test
    fun `a change made on the phone goes up on the version it was made on and becomes the synced list`() =
        runBlocking {
            db.replacePlaces(null, home)
            places.push(api)
            assertEquals("The first sync sends on the server's empty list", listOf(0L to home), sent)
            assertEquals(1L to home, places.synced().let { it.version to it.list })

            places.push(api)
            assertEquals("Nothing changed since", 1, sent.size)

            db.replacePlaces(home, work)
            storeAnswer = Answer.Ok(2)
            places.push(api)
            assertEquals(1L to work, sent.last())
            assertEquals(2L to work, places.synced().let { it.version to it.list })
        }

    @Test
    fun `after another writer stored a list the passes wait for JS to merge instead of sending each time`() =
        runBlocking {
            places.keep(3, home)
            db.replacePlaces(null, work)
            storeAnswer = Answer.Refused(409)
            places.push(api)
            assertTrue(places.synced().behind)
            places.push(api)
            assertEquals(1, sent.size)

            places.keep(4, work)
            assertFalse("A merge JS kept lets the passes send again", places.synced().behind)
            db.replacePlaces(work, home)
            storeAnswer = Answer.Ok(5)
            places.push(api)
            assertEquals(4L to home, sent.last())
        }

    @Test
    fun `an answer that lands after JS synced leaves JS's synced list as it is`() = runBlocking {
        val other = """{"places":[]}"""
        places.keep(3, home)
        db.replacePlaces(null, work)
        whileStoring = { places.keep(4, work) }
        storeAnswer = Answer.Refused(409)
        places.push(api)
        assertFalse("JS merged meanwhile, so the passes may send again", places.synced().behind)

        db.replacePlaces(work, home)
        whileStoring = { places.keep(6, other) }
        storeAnswer = Answer.Ok(5)
        places.push(api)
        val synced = places.synced().let { it.version to it.list }
        assertEquals("A slow answer never takes back a newer sync", 6L to other, synced)
    }

    @Test
    fun `a refusal other than a conflict or no answer leaves the change for the next pass`() = runBlocking {
        db.replacePlaces(null, home)
        storeAnswer = Answer.Retry(0)
        places.push(api)
        storeAnswer = Answer.Refused(403)
        places.push(api)
        assertEquals(listOf(0L to home, 0L to home), sent)
        assertFalse(places.synced().behind)
        assertNull(places.synced().list)
    }

    @Test
    fun `the synced list goes with the sync state, so a phone paired again joins its places to the account's`() {
        places.keep(7, home)
        sync.forget()
        assertEquals(0L to null, places.synced().let { it.version to it.list })

        places.keep(8, home)
        val kept = places.synced().let { it.version to it.list }
        assertEquals("A sync that ends after unpairing keeps nothing", 0L to null, kept)
    }

    private fun resetSingleton() {
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
        ApplicationProvider.getApplicationContext<Context>().deleteDatabase(DatabaseHelper.DATABASE_NAME)
    }

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
}
