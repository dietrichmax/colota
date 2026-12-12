package com.Colota.colotaserver.status

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.work.Configuration
import androidx.work.ListenableWorker
import androidx.work.NetworkType
import androidx.work.WorkManager
import androidx.work.testing.SynchronousExecutor
import androidx.work.testing.TestListenableWorkerBuilder
import androidx.work.testing.WorkManagerTestInitHelper
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.pairedClient
import com.Colota.data.DatabaseHelper
import com.Colota.data.SettingsKeys
import com.Colota.util.SecureStorageHelper
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkObject
import io.mockk.mockkStatic
import io.mockk.unmockkAll
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The status after a stop: sent once on a network the sync condition allows, tried again only when it failed. */
@RunWith(RobolectricTestRunner::class)
class StatusWorkerTest {

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val client = mockk<ColotaApi>()
    private val sender = mockk<StatusSender> {
        every { newestId() } returns 9
        coEvery { send(any(), any()) } returns Answer.Ok(Unit)
    }
    private var paired: ColotaApi? = client
    private lateinit var db: DatabaseHelper

    @Before
    fun setUp() {
        WorkManagerTestInitHelper.initializeTestWorkManager(
            context, Configuration.Builder().setExecutor(SynchronousExecutor()).build()
        )
        resetSingleton()
        db = DatabaseHelper.getInstance(context)
        db.saveSetting(SettingsKeys.TRACKING_ENABLED, "false")
        db.saveSetting("isOfflineMode", "false")
        db.saveSetting("syncCondition", "any")
        mockkObject(StatusSender.Companion)
        every { StatusSender.of(any()) } returns sender
        mockkObject(SecureStorageHelper.Companion)
        every { SecureStorageHelper.getInstance(any()) } returns mockk()
        mockkStatic("com.Colota.colotaserver.PairedClientKt")
        every { any<SecureStorageHelper>().pairedClient(any()) } answers { paired }
    }

    @After
    fun tearDown() {
        unmockkAll()
        db.close()
        resetSingleton()
    }

    @Test
    fun `a stopped phone sends its status once, and again only when the server didn't take it`() {
        assertEquals(ListenableWorker.Result.success(), run())
        coVerify(exactly = 1) { sender.send(client, 9) }

        for (answer in listOf(Answer.Retry(503), Answer.RateLimited(60))) {
            coEvery { sender.send(any(), any()) } returns answer
            assertEquals(ListenableWorker.Result.retry(), run())
        }
        coEvery { sender.send(any(), any()) } returns Answer.Refused(401)
        assertEquals("A removed phone has nobody to tell", ListenableWorker.Result.success(), run())
        coEvery { sender.send(any(), any()) } returns null
        assertEquals("The same status went already", ListenableWorker.Result.success(), run())
    }

    @Test
    fun `an unreachable server is given up after the last attempt, since nothing ends the work otherwise`() {
        coEvery { sender.send(any(), any()) } returns Answer.Retry(0)
        assertEquals(ListenableWorker.Result.retry(), run(attempt = StatusWorker.MAX_ATTEMPTS - 2))
        assertEquals(ListenableWorker.Result.failure(), run(attempt = StatusWorker.MAX_ATTEMPTS - 1))
    }

    @Test
    fun `nothing is sent once tracking runs again, in offline mode or unpaired`() {
        db.saveSetting(SettingsKeys.TRACKING_ENABLED, "true")
        assertEquals(ListenableWorker.Result.success(), run())
        db.saveSetting(SettingsKeys.TRACKING_ENABLED, "false")

        db.saveSetting("isOfflineMode", "true")
        assertEquals(ListenableWorker.Result.success(), run())
        db.saveSetting("isOfflineMode", "false")

        paired = null
        assertEquals(ListenableWorker.Result.success(), run())
        coVerify(exactly = 0) { sender.send(any(), any()) }
    }

    @Test
    fun `the send waits for a network the sync condition allows, and none it can't wait for is used`() {
        StatusWorker.enqueue(context)
        assertEquals(NetworkType.CONNECTED, queued().single().constraints.requiredNetworkType)

        db.saveSetting("syncCondition", "wifi_any")
        StatusWorker.enqueue(context)
        assertEquals(NetworkType.UNMETERED, queued().single { !it.state.isFinished }.constraints.requiredNetworkType)

        WorkManager.getInstance(context).cancelUniqueWork(StatusWorker.UNIQUE_WORK).result.get()
        for (condition in listOf("wifi_ssid", "vpn")) {
            db.saveSetting("syncCondition", condition)
            StatusWorker.enqueue(context)
            assertEquals(condition, emptyList<Any>(), queued().filter { !it.state.isFinished })
        }
    }

    private fun run(attempt: Int = 0) = runBlocking {
        TestListenableWorkerBuilder<StatusWorker>(context).setRunAttemptCount(attempt).build().doWork()
    }

    private fun resetSingleton() {
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
        context.deleteDatabase(DatabaseHelper.DATABASE_NAME)
    }

    private fun queued() = WorkManager.getInstance(context).getWorkInfosForUniqueWork(StatusWorker.UNIQUE_WORK).get()
}
