package com.Colota.colotaserver.sync

import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.StoredTrash
import com.Colota.colotaserver.TrashList
import com.Colota.colotaserver.places.AccountPlaces
import com.Colota.colotaserver.tripedits.AccountTripEdits
import com.Colota.colotaserver.status.StatusSender
import com.Colota.colotaserver.takeover.HistoryMismatch
import com.Colota.util.AppLogger
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import io.mockk.Runs
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.coVerifyOrder
import io.mockk.every
import io.mockk.just
import io.mockk.mockk
import io.mockk.mockkObject
import io.mockk.unmockkObject
import io.mockk.verify
import kotlinx.coroutines.runBlocking
import kotlin.coroutines.cancellation.CancellationException
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class ColotaUploadsTest {

    private val stored = mutableMapOf<String, String>()
    private val storage = mockk<SecureStorageHelper> {
        every { getString(any(), any()) } answers { stored[firstArg()] ?: secondArg() }
    }
    private val sync = mockk<ColotaSync>(relaxed = true)
    private val places = mockk<AccountPlaces>(relaxed = true)
    private val tripEdits = mockk<AccountTripEdits>(relaxed = true)
    private val api = mockk<ColotaApi>()
    private val clients = mutableListOf<Pair<String, String?>>()
    private var now = 0L
    private val uploads = ColotaUploads(
        sync, storage, { url, token -> clients += url to token; api }, statusSender(newest = 0), places, tripEdits
    ) { now }

    @Before
    fun setUp() {
        mockkObject(AppLogger)
        every { AppLogger.w(any(), any()) } just Runs
        every { AppLogger.e(any(), any(), any()) } just Runs
        coEvery { sync.sync(any(), any()) } returns Answer.Ok(Unit)
        coEvery { api.trash(any()) } returns Answer.Ok(TrashList("\"empty\"", emptyList()))
        coEvery { sync.purge(any(), any(), any()) } returns Answer.Ok(Unit)
    }

    @After
    fun tearDown() = unmockkObject(AppLogger)

    private fun statusSender(newest: Long) = mockk<StatusSender> {
        every { newestId() } returns newest
        coEvery { send(any(), any()) } returns Answer.Ok(Unit)
    }

    private fun pair() {
        stored[KEY_COLOTA_SERVER_URL] = "https://colota.example"
        stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
    }

    @Test
    fun `a phone without an address or a token sends nothing`() = runBlocking {
        uploads.run(userAsked = true)
        stored[KEY_COLOTA_SERVER_URL] = "https://colota.example"
        uploads.run(userAsked = true)

        assertEquals(emptyList<Pair<String, String?>>(), clients)
        coVerify(exactly = 0) { sync.sync(any(), any()) }
        verify(exactly = 0) { sync.release() }
    }

    @Test
    fun `a phone counts as paired by its token, and unreadable storage reads as unpaired`() {
        assertFalse(uploads.paired())
        pair()
        assertTrue(uploads.paired())
        every { storage.getString(KEY_COLOTA_DEVICE_TOKEN, any()) } throws SecurityException("Keystore")
        assertFalse(uploads.paired())
    }

    @Test
    fun `a paired phone syncs with its token, and held days send again only when the user asks`() = runBlocking {
        pair()

        uploads.run(userAsked = false)
        verify(exactly = 0) { sync.release() }

        uploads.run(userAsked = true)
        coVerifyOrder {
            sync.sync(api, any())
            sync.release()
            sync.sync(api, any())
        }
        assertEquals(listOf("https://colota.example" to "token", "https://colota.example" to "token"), clients)
    }

    @Test
    fun `a pass sends a places change, the trip edits and the status after its uploads and the trash`() =
        runBlocking {
            val status = statusSender(newest = 41)
            val uploads = ColotaUploads(sync, storage, { _, _ -> api }, status, places, tripEdits) { now }
            pair()

            uploads.run(userAsked = false)

            coVerifyOrder {
                status.newestId()
                sync.sync(api, any())
                api.trash(any())
                places.push(api)
                tripEdits.sync(api)
                status.send(api, 41)
            }
        }

    @Test
    fun `the status never changes how a pass ended, and goes when the uploads failed but not into a rate limit`() =
        runBlocking {
            val status = statusSender(newest = 41)
            coEvery { status.send(any(), any()) } returns Answer.Retry(503)
            val uploads = ColotaUploads(sync, storage, { _, _ -> api }, status, places, tripEdits) { now }
            pair()

            uploads.run(userAsked = false)
            verify { sync.recordOutcome(Answer.Ok(Unit), false) }
            uploads.run(userAsked = false)
            coVerify(exactly = 2) { sync.sync(any(), any()) }

            coEvery { sync.sync(any(), any()) } returns Answer.Retry(0)
            uploads.run(userAsked = false)
            coVerify(exactly = 3) { status.send(api, 41) }

            coEvery { sync.sync(any(), any()) } returns Answer.RateLimited(60)
            uploads.run(userAsked = true)
            coVerify(exactly = 4) { sync.sync(any(), any()) }
            coVerify(exactly = 3) { status.send(any(), any()) }
            coVerify(exactly = 3) { places.push(any()) }
            coVerify(exactly = 3) { tripEdits.sync(any()) }
        }

    @Test
    fun `starting sends the status without waiting for a pass, and an unpaired phone sends none`() =
        runBlocking {
            val status = statusSender(newest = 7)
            val uploads = ColotaUploads(sync, storage, { _, _ -> api }, status, places, tripEdits) { now }

            uploads.started()
            coVerify(exactly = 0) { status.send(any(), any()) }

            pair()
            uploads.started()
            coVerify { status.send(api, 7) }
            coVerify(exactly = 0) { sync.sync(any(), any()) }
        }

    @Test
    fun `failed passes back off like the endpoint, the user asking ignores it and a success resets it`() = runBlocking {
        pair()
        coEvery { sync.sync(any(), any()) } returns Answer.Retry(503)

        uploads.run(userAsked = false)
        now += 29_999
        uploads.run(userAsked = false)
        coVerify(exactly = 1) { sync.sync(any(), any()) }
        now += 1
        uploads.run(userAsked = false)
        coVerify(exactly = 2) { sync.sync(any(), any()) }
        // The second failure in a row waits a minute.
        now += 59_999
        uploads.run(userAsked = false)
        coVerify(exactly = 2) { sync.sync(any(), any()) }

        coEvery { sync.sync(any(), any()) } returns Answer.Ok(Unit)
        uploads.run(userAsked = true)
        coVerify(exactly = 3) { sync.sync(any(), any()) }
        uploads.run(userAsked = false)
        coVerify(exactly = 4) { sync.sync(any(), any()) }

        // After a success the count starts again at 30 s.
        coEvery { sync.sync(any(), any()) } returns Answer.Retry(0)
        uploads.run(userAsked = false)
        now += 30_000
        uploads.run(userAsked = false)
        coVerify(exactly = 6) { sync.sync(any(), any()) }
        verify { AppLogger.w(any(), match { it.contains("Retry") }) }
    }

    @Test
    fun `a new connection lifts the hold of a failed pass but not of a 429`() = runBlocking {
        pair()
        coEvery { sync.sync(any(), any()) } returnsMany listOf(Answer.Retry(0), Answer.RateLimited(120))

        uploads.run(userAsked = false)
        uploads.run(userAsked = false)
        coVerify(exactly = 1) { sync.sync(any(), any()) }
        uploads.run(userAsked = false, reconnected = true)
        coVerify(exactly = 2) { sync.sync(any(), any()) }

        uploads.run(userAsked = false, reconnected = true)
        coVerify(exactly = 2) { sync.sync(any(), any()) }
    }

    @Test
    fun `only a refusal and a finished pass leave nothing to retry`() = runBlocking {
        pair()
        val answers = listOf(Answer.Retry(503), Answer.RateLimited(0), Answer.Refused(403), Answer.Ok(Unit))
        coEvery { sync.sync(any(), any()) } returnsMany answers

        val retried = answers.map {
            uploads.run(userAsked = true)
            uploads.willRetry
        }

        assertEquals(listOf(true, true, false, false), retried)
    }

    /** The loop waits out the hold, so none at all would ask again without a pause. */
    @Test
    fun `a 429 with a wait of 0 still holds for a second`() = runBlocking {
        pair()
        coEvery { sync.sync(any(), any()) } returns Answer.RateLimited(0)
        uploads.run(userAsked = false)
        assertEquals(1_000, uploads.holdMs())
    }

    @Test
    fun `a new connection starts the backoff again`() = runBlocking {
        pair()
        coEvery { sync.sync(any(), any()) } returns Answer.Retry(0)
        repeat(4) {
            uploads.run(userAsked = false)
            now += uploads.holdMs()
        }
        uploads.run(userAsked = false)
        assertEquals(900_000, uploads.holdMs())

        uploads.run(userAsked = false, reconnected = true)
        assertEquals(30_000, uploads.holdMs())
    }

    @Test
    fun `a 429 holds for its Retry-After, at most 15 minutes, and 15 minutes without one`() = runBlocking {
        pair()
        coEvery { sync.sync(any(), any()) } returnsMany listOf(
            Answer.RateLimited(120), Answer.RateLimited(86_400), Answer.RateLimited(null), Answer.Ok(Unit)
        )

        uploads.run(userAsked = false)
        now += 119_999
        uploads.run(userAsked = false)
        coVerify(exactly = 1) { sync.sync(any(), any()) }
        now += 1
        uploads.run(userAsked = false)
        coVerify(exactly = 2) { sync.sync(any(), any()) }

        now += ColotaUploads.MAX_RATE_LIMIT_SECONDS * 1000
        uploads.run(userAsked = false)
        coVerify(exactly = 3) { sync.sync(any(), any()) }

        now += ColotaUploads.MAX_RATE_LIMIT_SECONDS * 1000 - 1
        uploads.run(userAsked = false)
        coVerify(exactly = 3) { sync.sync(any(), any()) }
        now += 1
        uploads.run(userAsked = false)
        coVerify(exactly = 4) { sync.sync(any(), any()) }
    }

    @Test
    fun `a removed or switched phone stops sending until the user asks, instead of resending every minute`() =
        runBlocking {
            pair()
            coEvery { sync.sync(any(), any()) } returns Answer.Refused(403)

            uploads.run(userAsked = false)
            now += 365L * 24 * 3600 * 1000
            uploads.run(userAsked = false)
            coVerify(exactly = 1) { sync.sync(any(), any()) }

            uploads.run(userAsked = true)
            coVerify(exactly = 2) { sync.sync(any(), any()) }
        }

    @Test
    fun `a throwing pass or storage is logged, backs off and doesn't take the sync loop down`() = runBlocking {
        pair()
        coEvery { sync.sync(any(), any()) } throws IllegalStateException("Restore in progress")

        uploads.run(userAsked = false)
        verify { AppLogger.e(any(), any(), any<IllegalStateException>()) }
        uploads.run(userAsked = false)
        coVerify(exactly = 1) { sync.sync(any(), any()) }

        every { storage.getString(KEY_COLOTA_SERVER_URL, any()) } throws SecurityException("Keystore")
        uploads.run(userAsked = true)
        verify { AppLogger.e(any(), any(), any<SecurityException>()) }
    }

    @Test
    fun `a history that doesn't check out is kept as its own failure, backs off and still applies the trash`() =
        runBlocking {
            pair()
            coEvery { sync.sync(any(), any()) } throws HistoryMismatch("A block doesn't open")

            uploads.run(userAsked = false)
            uploads.run(userAsked = false)

            verify { sync.recordOutcome(Answer.Retry(0), true) }
            verify { sync.applyTrash(any()) }
            coVerify(exactly = 1) { sync.sync(any(), any()) }
        }

    @Test
    fun `a cancelled pass is not logged as a failure`() {
        pair()
        coEvery { sync.sync(any(), any()) } throws CancellationException("Service stopped")

        assertThrows(CancellationException::class.java) { runBlocking { uploads.run(userAsked = false) } }
        verify(exactly = 0) { AppLogger.e(any(), any(), any()) }
    }

    @Test
    fun `each pass keeps how it ended and tells the screen, and a held pass neither`() = runBlocking {
        pair()
        var passes = 0
        val told = ColotaUploads(
            sync, storage, { _, _ -> api }, statusSender(newest = 0), places, tripEdits, onPass = { passes++ }
        ) { now }
        coEvery { sync.sync(any(), any()) } returns Answer.Refused(401)

        told.run(userAsked = false)
        told.run(userAsked = false)

        verify(exactly = 1) { sync.recordOutcome(any()) }
        verify { sync.recordOutcome(Answer.Refused(401)) }
        assertEquals(1, passes)
    }

    @Test
    fun `a pass whose outcome can't be kept still tells the screen and never throws`() = runBlocking {
        pair()
        var passes = 0
        val told = ColotaUploads(
            sync, storage, { _, _ -> api }, statusSender(newest = 0), places, tripEdits, onPass = { passes++ }
        ) { now }
        every { sync.recordOutcome(any()) } throws IllegalStateException("The database is being restored")

        told.run(userAsked = true)

        assertEquals(1, passes)
    }

    @Test
    fun `each pass applies the trash after sealing, so points sealed in it hide too, then purges`() = runBlocking {
        pair()
        val trash = listOf(StoredTrash("t", byteArrayOf(1), 1, due = false))
        coEvery { api.trash(any()) } returns Answer.Ok(TrashList("\"t\"", trash))

        uploads.run(userAsked = false)

        coVerifyOrder {
            sync.sync(api, any())
            api.trash(any())
            sync.applyTrash(trash)
            sync.purge(api, trash, any())
        }
    }

    @Test
    fun `an unchanged trash is applied and purged again from the last list, so a purge that failed goes on`() =
        runBlocking {
            pair()
            val trash = listOf(StoredTrash("t", byteArrayOf(1), 1, due = true))
            coEvery { api.trash(null) } returns Answer.Ok(TrashList("\"t\"", trash))
            coEvery { api.trash("\"t\"") } returns Answer.Ok(null)
            coEvery { sync.purge(any(), any(), any()) } returns Answer.Retry(503)

            repeat(3) { uploads.run(userAsked = false) }

            coVerify(exactly = 1) { api.trash(null) }
            verify(exactly = 3) { sync.applyTrash(trash) }
            coVerify(exactly = 3) { sync.purge(api, trash, any()) }
        }

    @Test
    fun `a trash that can't be read or applied leaves the pass's answer alone, so uploads don't back off for it`() =
        runBlocking {
            pair()
            coEvery { api.trash(any()) } returns Answer.RateLimited(60)
            uploads.run(userAsked = false)
            coEvery { api.trash(any()) } returns Answer.Ok(TrashList("\"empty\"", emptyList()))
            every { sync.applyTrash(any()) } throws IllegalStateException("The database is being restored")
            uploads.run(userAsked = false)

            verify(exactly = 2) { sync.recordOutcome(Answer.Ok(Unit)) }
            coVerify(exactly = 2) { sync.sync(any(), any()) }
        }
}
