package com.Colota.bridge

import com.Colota.network.NetworkMonitor
import com.Colota.service.ServiceConfig
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** A sync a screen starts uses the connection only as the tracking service's passes would. */
class SyncGateTest {

    private var ssid = "HomeNet"
    private val network = mockk<NetworkMonitor>(relaxed = true) {
        every { isNetworkAvailable() } returns true
        every { readSsidOnce(any()) } answers { firstArg<(String) -> Unit>()(ssid) }
    }

    private fun allows(config: ServiceConfig) = runBlocking { SyncGate(network) { config }.allows() }

    @Test
    fun `offline mode and a connection without internet keep it off whatever the condition`() {
        assertFalse(allows(ServiceConfig(isOfflineMode = true)))
        every { network.isNetworkAvailable() } returns false
        assertFalse(allows(ServiceConfig()))
    }

    @Test
    fun `each sync condition is the one Tracking & sync sets`() {
        assertTrue(allows(ServiceConfig(syncCondition = "any")))

        every { network.isUnmeteredConnection() } returns false
        assertFalse(allows(ServiceConfig(syncCondition = "wifi_any")))
        every { network.isUnmeteredConnection() } returns true
        assertTrue(allows(ServiceConfig(syncCondition = "wifi_any")))

        every { network.isVpnConnected() } returns false
        assertFalse(allows(ServiceConfig(syncCondition = "vpn")))
        every { network.isVpnConnected() } returns true
        assertTrue(allows(ServiceConfig(syncCondition = "vpn")))
    }

    @Test
    fun `the named Wi-Fi is read once, since outside the service nothing keeps its name`() {
        assertTrue(allows(ServiceConfig(syncCondition = "wifi_ssid", syncSsid = "homenet")))
        ssid = "Cafe"
        assertFalse(allows(ServiceConfig(syncCondition = "wifi_ssid", syncSsid = "HomeNet")))
        // Without a name the condition can't hold, and the location-flagged probe isn't worth starting.
        ssid = ""
        assertFalse(allows(ServiceConfig(syncCondition = "wifi_ssid", syncSsid = "")))
        verify(exactly = 2) { network.readSsidOnce(any()) }
    }
}
