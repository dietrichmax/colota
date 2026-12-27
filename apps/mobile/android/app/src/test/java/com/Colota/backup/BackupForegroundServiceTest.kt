package com.Colota.backup

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class BackupForegroundServiceTest {

    private val app = ApplicationProvider.getApplicationContext<Application>()
    private val controller = Robolectric.buildService(BackupForegroundService::class.java).create()
    private val service = shadowOf(controller.get())

    private fun deliverNext(startId: Int) {
        controller.get().onStartCommand(shadowOf(app).nextStartedService, 0, startId)
    }

    @Test
    fun `a backup that fails at once calls startForeground before it stops`() {
        BackupForegroundService.start(app, "Encrypting")
        BackupForegroundService.stop(app)
        assertNull(shadowOf(app).nextStoppedService)

        deliverNext(startId = 1)
        assertNotNull(service.lastForegroundNotification)
        assertFalse(service.isStoppedBySelf)

        deliverNext(startId = 2)
        assertTrue(service.isStoppedBySelf)
    }

    @Test
    fun `a stop names its own start, so Android keeps a service the next backup already started`() {
        BackupForegroundService.stop(app)

        deliverNext(startId = 7)

        assertEquals(7, service.stopSelfId)
    }
}
