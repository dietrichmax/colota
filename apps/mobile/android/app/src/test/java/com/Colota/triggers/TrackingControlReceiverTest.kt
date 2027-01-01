package com.Colota.triggers

import android.content.Intent
import android.os.Looper
import com.Colota.R
import io.mockk.every
import io.mockk.mockkObject
import io.mockk.unmockkObject
import io.mockk.verify
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowToast

@RunWith(RobolectricTestRunner::class)
class TrackingControlReceiverTest {

    private val app = RuntimeEnvironment.getApplication()

    @After
    fun tearDown() = unmockkObject(TrackingControl)

    /** The automation user reads the toast as the result, so a start that did nothing must not say it started. */
    @Test
    fun `an ignored start shows no toast`() {
        mockkObject(TrackingControl)
        every { TrackingControl.start(any(), any()) } returns false
        every { TrackingControl.stop(any(), any()) } returns true

        broadcast(TrackingControlReceiver.ACTION_START)
        verify(timeout = 5_000) { TrackingControl.start(any(), any()) }
        broadcast(TrackingControlReceiver.ACTION_STOP)

        assertOnlyToast(R.string.toast_tracking_stopped)
    }

    @Test
    fun `an ignored stop shows no toast`() {
        mockkObject(TrackingControl)
        every { TrackingControl.stop(any(), any()) } returns false
        every { TrackingControl.start(any(), any()) } returns true

        broadcast(TrackingControlReceiver.ACTION_STOP)
        verify(timeout = 5_000) { TrackingControl.stop(any(), any()) }
        broadcast(TrackingControlReceiver.ACTION_START)

        assertOnlyToast(R.string.toast_tracking_started)
    }

    private fun broadcast(action: String) {
        app.sendBroadcast(Intent(action).setPackage(app.packageName))
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun assertOnlyToast(expected: Int) {
        val text = app.getString(expected)
        val deadline = System.currentTimeMillis() + 5_000
        while (ShadowToast.getTextOfLatestToast() != text && System.currentTimeMillis() < deadline) {
            Thread.sleep(10)
            shadowOf(Looper.getMainLooper()).idle()
        }
        assertEquals(text, ShadowToast.getTextOfLatestToast())
        assertEquals(1, ShadowToast.shownToastCount())
    }
}
