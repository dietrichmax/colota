/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.service

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.Colota.data.DatabaseHelper
import com.Colota.data.SettingsKeys
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkObject
import io.mockk.unmockkObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** A refresh is a lightweight action, so one that reaches no tracking instance would start one. */
@RunWith(RobolectricTestRunner::class)
class RefreshNotificationTest {

    private lateinit var app: Application

    private fun running(value: Boolean) {
        every { LocationForegroundService.isRunning } returns value
    }

    private fun tracking(value: Boolean) =
        DatabaseHelper.getInstance(app).saveSetting(SettingsKeys.TRACKING_ENABLED, value.toString())

    @Before
    fun setUp() {
        app = ApplicationProvider.getApplicationContext()
        mockkObject(LocationForegroundService.Companion)
    }

    @After
    fun tearDown() = unmockkObject(LocationForegroundService.Companion)

    @Test
    fun `a running service that tracks redraws its notification`() {
        running(true)
        tracking(true)

        LocationForegroundService.refreshNotification(app)

        assertEquals(LocationForegroundService.ACTION_REFRESH_NOTIFICATION, shadowOf(app).nextStartedService?.action)
    }

    @Test
    fun `without an instance nothing is started, so a refresh never starts tracking`() {
        running(false)
        tracking(true)

        LocationForegroundService.refreshNotification(app)

        assertNull(shadowOf(app).nextStartedService)
    }

    @Test
    fun `a refresh racing a stop starts nothing, since a stop turns tracking off first`() {
        running(true)
        tracking(false)

        LocationForegroundService.refreshNotification(app)

        assertNull(shadowOf(app).nextStartedService)
    }

    @Test
    fun `a settings read that fails is swallowed, so the delete that asked for the refresh still succeeds`() {
        running(true)
        mockkObject(DatabaseHelper.Companion)
        try {
            val broken = mockk<DatabaseHelper> { every { getSetting(any(), any()) } throws IllegalStateException() }
            every { DatabaseHelper.getInstance(any()) } returns broken

            LocationForegroundService.refreshNotification(app)

            assertNull(shadowOf(app).nextStartedService)
        } finally {
            unmockkObject(DatabaseHelper.Companion)
        }
    }
}
