package com.Colota.triggers

import com.Colota.data.DatabaseHelper
import com.Colota.service.LocationForegroundService
import com.Colota.service.NotificationHelper
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class TrackingControlTest {

    @After
    fun tearDown() = DatabaseHelper.setRestoreInProgress(false)

    @Test
    fun `a stop goes through the service and carries its reason by name`() {
        val app = RuntimeEnvironment.getApplication()

        TrackingControl.stop(app, NotificationHelper.StopReason.AUTOMATION)

        val started = shadowOf(app).nextStartedService
        assertEquals(LocationForegroundService.ACTION_STOP_REQUEST, started.action)
        assertEquals("AUTOMATION", started.getStringExtra(LocationForegroundService.EXTRA_STOP_REASON))
    }

    /** The service writes its settings when it starts and stops, and a write refused by the restore crashes the app. */
    @Test
    fun `a start or stop during a restore never reaches the service`() {
        val app = RuntimeEnvironment.getApplication()
        DatabaseHelper.setRestoreInProgress(true)

        assertFalse(TrackingControl.start(app, "Started via shortcut"))
        assertFalse(TrackingControl.stop(app, NotificationHelper.StopReason.SHORTCUT))
        assertNull(shadowOf(app).nextStartedService)

        DatabaseHelper.setRestoreInProgress(false)
        assertTrue(TrackingControl.start(app, "Started via shortcut"))
        assertEquals(LocationForegroundService::class.java.name, shadowOf(app).nextStartedService.component?.className)
    }
}
