package com.Colota.colotaserver.live

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.work.Configuration
import androidx.work.ListenableWorker
import androidx.work.NetworkType
import androidx.work.WorkManager
import androidx.work.testing.SynchronousExecutor
import androidx.work.testing.TestListenableWorkerBuilder
import androidx.work.testing.WorkManagerTestInitHelper
import com.Colota.data.DatabaseHelper
import com.Colota.util.SecureStorageHelper
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkObject
import io.mockk.unmockkAll
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A link the user ended has to end on the server too, also when tracking stopped and nothing else runs. */
@RunWith(RobolectricTestRunner::class)
class LiveEndWorkerTest {

    private val context = ApplicationProvider.getApplicationContext<Context>()

    @Before
    fun setUp() {
        WorkManagerTestInitHelper.initializeTestWorkManager(
            context, Configuration.Builder().setExecutor(SynchronousExecutor()).build()
        )
        mockkObject(DatabaseHelper.Companion)
        every { DatabaseHelper.getInstance(any()) } returns mockk {
            every { getSetting("syncCondition", any()) } returns "wifi_ssid"
            every { getSetting("isOfflineMode", any()) } returns "true"
        }
        mockkObject(SecureStorageHelper.Companion)
        every { SecureStorageHelper.getInstance(any()) } returns mockk(relaxed = true) {
            every { getString(any(), any()) } answers { secondArg() }
        }
    }

    @After
    fun tearDown() = unmockkAll()

    @Test
    fun `an end waits for any network, also in offline mode and off the sync Wi-Fi, since it carries no location`() {
        LiveSharing.of(context) {}.end("link")
        assertEquals(NetworkType.CONNECTED, queued().single().constraints.requiredNetworkType)
    }

    @Test
    fun `a second end is tried at once, not when the first one's next try is due`() {
        LiveEndWorker.enqueue(context)
        val first = queued().single().id
        LiveEndWorker.enqueue(context)
        assertNotEquals(first, queued().single { !it.state.isFinished }.id)
    }

    @Test
    fun `it tries again until no link is left to end`() {
        val live = mockk<LiveSharing>()
        mockkObject(LiveSharing.Companion)
        every { LiveSharing.of(any(), any()) } returns live

        coEvery { live.finishEnding() } returns false
        assertEquals(ListenableWorker.Result.retry(), run())
        coEvery { live.finishEnding() } throws IllegalStateException("storage")
        assertEquals(ListenableWorker.Result.retry(), run())
        coEvery { live.finishEnding() } returns true
        assertEquals(ListenableWorker.Result.success(), run())
    }

    private fun run() = runBlocking { TestListenableWorkerBuilder<LiveEndWorker>(context).build().doWork() }

    private fun queued() = WorkManager.getInstance(context).getWorkInfosForUniqueWork(LiveEndWorker.UNIQUE_WORK).get()
}
