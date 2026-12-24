/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.bridge

import android.content.Context
import android.net.ConnectivityManager
import com.Colota.util.AppLogger
import com.Colota.util.SecureStorageHelper
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import io.mockk.*
import org.junit.After
import org.junit.Before
import org.junit.Test

class MtlsBridgeModuleTest {

    private val connectivity = mockk<ConnectivityManager>(relaxed = true)
    private val context = mockk<ReactApplicationContext>(relaxed = true)

    @Before
    fun setUp() {
        every { context.getSystemService(Context.CONNECTIVITY_SERVICE) } returns connectivity
        mockkObject(AppLogger)
        every { AppLogger.w(any(), any()) } just Runs
        every { AppLogger.e(any(), any(), any()) } just Runs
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
        val registered = slot<ConnectivityManager.NetworkCallback>()
        every { connectivity.registerDefaultNetworkCallback(capture(registered)) } just Runs

        MtlsBridgeModule(context).invalidate()

        verify(exactly = 1) { connectivity.unregisterNetworkCallback(registered.captured) }
    }

    /** The JVM has no AndroidKeyStore, so the delete fails here the way a broken keystore does on a phone. */
    @Test
    fun `a certificate the keystore keeps is reported, not taken for removed`() {
        val promise = mockk<Promise>(relaxed = true)

        MtlsBridgeModule(context).clearClientCert(promise)

        verify(timeout = 5000) { promise.reject("E_MTLS", any<String>(), any<Throwable>()) }
        verify(exactly = 0) { promise.resolve(any()) }
    }
}
