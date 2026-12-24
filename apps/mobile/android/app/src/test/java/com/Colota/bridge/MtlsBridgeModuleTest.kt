/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.bridge

import android.content.Context
import android.net.ConnectivityManager
import com.Colota.util.AppLogger
import com.Colota.util.SecureStorageHelper
import com.facebook.react.bridge.ReactApplicationContext
import io.mockk.*
import org.junit.After
import org.junit.Before
import org.junit.Test

class MtlsBridgeModuleTest {

    @Before
    fun setUp() {
        mockkObject(AppLogger)
        every { AppLogger.w(any(), any()) } just Runs
        mockkObject(SecureStorageHelper.Companion)
        every { SecureStorageHelper.getInstance(any()) } returns mockk(relaxed = true)
    }

    @After
    fun tearDown() {
        unmockkObject(SecureStorageHelper.Companion)
        unmockkObject(AppLogger)
    }

    /** A React reload builds a new module, so the old one's callback would stay registered until the app process ends. */
    @Test
    fun `invalidate unregisters the network callback`() {
        val connectivity = mockk<ConnectivityManager>(relaxed = true)
        val registered = slot<ConnectivityManager.NetworkCallback>()
        every { connectivity.registerDefaultNetworkCallback(capture(registered)) } just Runs
        val context = mockk<ReactApplicationContext>(relaxed = true)
        every { context.getSystemService(Context.CONNECTIVITY_SERVICE) } returns connectivity

        MtlsBridgeModule(context).invalidate()

        verify(exactly = 1) { connectivity.unregisterNetworkCallback(registered.captured) }
    }
}
