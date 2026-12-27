/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Handler
import androidx.car.app.connection.CarConnection
import androidx.lifecycle.LiveData
import androidx.lifecycle.Observer
import io.mockk.*
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import com.Colota.network.NetworkMonitor
import com.Colota.util.AppLogger
import com.Colota.util.DeviceInfoHelper
import org.junit.After

/**
 * Tests for ConditionMonitor:
 * - start() lifecycle (initial state, receiver registration, car connection)
 * - Charging BroadcastReceiver (power connected/disconnected events)
 * - Car connection lifecycle (start/stop, observer cleanup)
 * - stop() cleanup (unregister, null-safety, exception handling)
 */
class ConditionMonitorTest {

    private lateinit var mockContext: Context
    private lateinit var mockNetworkMonitor: NetworkMonitor
    private lateinit var mockProfileManager: ProfileManager
    private lateinit var mockHandler: Handler
    private lateinit var monitor: ConditionMonitor

    @Before
    fun setUp() {
        mockContext = mockk(relaxed = true)
        mockNetworkMonitor = mockk(relaxed = true)
        mockProfileManager = mockk(relaxed = true)
        mockHandler = mockk(relaxed = true)

        // Execute handler.post() runnables synchronously
        every { mockHandler.post(any()) } answers {
            firstArg<Runnable>().run()
            true
        }

        monitor = createMonitor()
        mockBattery(plugged = false)

        // By default, return all condition types so monitors are started
        every { mockProfileManager.getNeededConditionTypes() } returns setOf(
            ProfileConstants.CONDITION_CHARGING,
            ProfileConstants.CONDITION_ANDROID_AUTO
        )

        mockkObject(AppLogger)
        every { AppLogger.d(any(), any()) } just Runs
        every { AppLogger.i(any(), any()) } just Runs
        every { AppLogger.w(any(), any()) } just Runs
        every { AppLogger.e(any(), any(), any()) } just Runs
    }

    @After
    fun tearDown() {
        unmockkObject(AppLogger)
    }

    // ========================================================================
    // start — initial state and registration
    // ========================================================================

    @Test
    fun `start reports a plugged-in phone as charging even when a charge limit holds the battery`() {
        // The Charging condition means plugged in, and a settings change calls start() again
        mockBattery(plugged = true, status = BatteryManager.BATTERY_STATUS_NOT_CHARGING)
        monitor.start()
        verify { mockProfileManager.onChargingStateChanged(true) }
    }

    @Test
    fun `start reports an unplugged phone as not charging`() {
        mockBattery(plugged = false)
        monitor.start()
        verify { mockProfileManager.onChargingStateChanged(false) }
    }

    @Test
    fun `start registers charging broadcast receiver`() {
        monitor.start()
        verify { mockContext.registerReceiver(any(), any<IntentFilter>()) }
    }

    @Test
    fun `start calls stop first to prevent duplicate registrations`() {
        val oldReceiver = mockk<BroadcastReceiver>()
        setField(monitor, "chargingReceiver", oldReceiver)

        monitor.start()

        verify { mockContext.unregisterReceiver(oldReceiver) }
    }

    @Test
    fun `start begins car connection monitoring`() {
        monitor.start()
        verify { monitor["startCarConnectionMonitor"]() }
    }

    // ========================================================================
    // Wi-Fi condition source
    // ========================================================================

    @Test
    fun `start probes the SSID once when a profile watches the network`() {
        every { mockProfileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_WIFI_SSID)
        every { mockNetworkMonitor.isWifiConnected() } returns true
        every { mockNetworkMonitor.readSsidOnce(any()) } answers {
            firstArg<(String) -> Unit>().invoke("HomeNet")
        }

        monitor.start()

        verify { mockNetworkMonitor.setWifiStateListener(any()) }
        verify { mockNetworkMonitor.readSsidOnce(any()) }
        verify { mockProfileManager.onWifiStateChanged(true, "HomeNet") }
    }

    @Test
    fun `wifi changes re-read the SSID and reach the profile manager`() {
        every { mockProfileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_WIFI_SSID)
        // start() stops first (clearing the listener with null), so keep the last registration.
        var listener: (() -> Unit)? = null
        every { mockNetworkMonitor.setWifiStateListener(any()) } answers { listener = firstArg() }
        every { mockNetworkMonitor.isWifiConnected() } returns false

        monitor.start()
        verify { mockProfileManager.onWifiStateChanged(false, "") }
        assertNotNull(listener)

        every { mockNetworkMonitor.isWifiConnected() } returns true
        every { mockNetworkMonitor.readSsidOnce(any()) } answers {
            firstArg<(String) -> Unit>().invoke("HomeNet")
        }
        listener!!.invoke()

        verify { mockProfileManager.onWifiStateChanged(true, "HomeNet") }
    }

    @Test
    fun `the any-wifi condition is pushed without touching the SSID`() {
        every { mockProfileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_WIFI_ANY)
        every { mockNetworkMonitor.isWifiConnected() } returns true

        monitor.start()

        verify { mockProfileManager.onWifiStateChanged(true, "") }
        verify(exactly = 0) { mockNetworkMonitor.readSsidOnce(any()) }
    }

    @Test
    fun `Location coming back re-reads the network name`() {
        every { mockProfileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_WIFI_SSID)
        every { mockNetworkMonitor.isWifiConnected() } returns true
        var name = ""
        every { mockNetworkMonitor.readSsidOnce(any()) } answers { firstArg<(String) -> Unit>().invoke(name) }

        monitor.start()
        verify { mockProfileManager.onWifiStateChanged(true, "") }

        name = "HomeNet"
        monitor.onLocationEnabled()

        verify { mockProfileManager.onWifiStateChanged(true, "HomeNet") }
    }

    @Test
    fun `Location coming back reads nothing without a Wi-Fi condition`() {

        monitor.start()
        monitor.onLocationEnabled()

        verify(exactly = 0) { mockNetworkMonitor.readSsidOnce(any()) }
        verify(exactly = 0) { mockProfileManager.onWifiStateChanged(any(), any()) }
    }

    /** Probes can answer out of order. */
    @Test
    fun `a probe result superseded by a newer network change is dropped`() {
        every { mockProfileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_WIFI_SSID)
        every { mockNetworkMonitor.isWifiConnected() } returns true
        var listener: (() -> Unit)? = null
        every { mockNetworkMonitor.setWifiStateListener(any()) } answers { listener = firstArg() }
        val pending = mutableListOf<(String) -> Unit>()
        every { mockNetworkMonitor.readSsidOnce(any()) } answers { pending.add(firstArg()) }

        monitor.start()
        listener!!.invoke()
        pending[1]("NewNet")
        pending[0]("OldNet")

        verify(exactly = 1) { mockProfileManager.onWifiStateChanged(true, "NewNet") }
        verify(exactly = 0) { mockProfileManager.onWifiStateChanged(true, "OldNet") }
    }

    @Test
    fun `start does not register the wifi listener without a wifi condition`() {

        monitor.start()

        // stop() clears the listener first, so one call total and it is a clear, not a registration.
        verify(exactly = 1) { mockNetworkMonitor.setWifiStateListener(isNull()) }
        verify(exactly = 0) { mockNetworkMonitor.setWifiStateListener(isNull(inverse = true)) }
    }

    @Test
    fun `stop clears the wifi listener`() {
        every { mockProfileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_WIFI_SSID)

        monitor.start()
        monitor.stop()

        // Once from start()'s stop-first and once from the explicit stop().
        verify(exactly = 2) { mockNetworkMonitor.setWifiStateListener(isNull()) }
    }

    // ========================================================================
    // Bluetooth condition source
    // ========================================================================

    @Test
    fun `start reports no devices when the phone has no Bluetooth`() {
        every { mockProfileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_BLUETOOTH_DEVICE)
        every { mockContext.getSystemService(Context.BLUETOOTH_SERVICE) } returns null

        monitor.start()

        verify { mockProfileManager.onBluetoothDevicesChanged(emptySet()) }
        verify(exactly = 0) { mockContext.registerReceiver(any(), any<IntentFilter>()) }
    }

    @Test
    fun `start does not touch Bluetooth without a Bluetooth condition`() {
        monitor.start()

        verify(exactly = 0) { mockContext.getSystemService(Context.BLUETOOTH_SERVICE) }
    }

    // ========================================================================
    // Charging receiver — power events
    // ========================================================================

    @Test
    fun `charging receiver notifies profileManager on power connected`() {
        monitor.start()

        val receiver = getField(monitor, "chargingReceiver") as BroadcastReceiver
        val intent = mockk<Intent> { every { action } returns Intent.ACTION_POWER_CONNECTED }
        receiver.onReceive(mockContext, intent)

        verify { mockProfileManager.onChargingStateChanged(true) }
    }

    @Test
    fun `charging receiver notifies profileManager on power disconnected`() {
        mockBattery(plugged = true)
        monitor.start()

        val receiver = getField(monitor, "chargingReceiver") as BroadcastReceiver
        val intent = mockk<Intent> { every { action } returns Intent.ACTION_POWER_DISCONNECTED }
        receiver.onReceive(mockContext, intent)

        verify { mockProfileManager.onChargingStateChanged(false) }
    }

    @Test
    fun `charging receiver ignores unrelated actions`() {
        monitor.start()

        // start() called onChargingStateChanged(false) once
        verify(exactly = 1) { mockProfileManager.onChargingStateChanged(any()) }

        val receiver = getField(monitor, "chargingReceiver") as BroadcastReceiver
        val intent = mockk<Intent> { every { action } returns "com.example.UNRELATED" }
        receiver.onReceive(mockContext, intent)

        // Still only 1 call — the unrelated action was ignored
        verify(exactly = 1) { mockProfileManager.onChargingStateChanged(any()) }
    }

    // ========================================================================
    // stop — cleanup
    // ========================================================================

    @Test
    fun `stop unregisters charging receiver`() {
        monitor.start()

        val receiver = getField(monitor, "chargingReceiver") as BroadcastReceiver
        monitor.stop()

        verify { mockContext.unregisterReceiver(receiver) }
        assertNull(getField(monitor, "chargingReceiver"))
    }

    @Test
    fun `stop handles already unregistered receiver gracefully`() {
        val receiver = mockk<BroadcastReceiver>()
        setField(monitor, "chargingReceiver", receiver)
        every { mockContext.unregisterReceiver(receiver) } throws IllegalArgumentException("not registered")

        // Should not throw
        monitor.stop()
        assertNull(getField(monitor, "chargingReceiver"))
    }

    @Test
    fun `stop when nothing registered does not crash`() {
        // All fields null from Unsafe allocation — no receivers, no car connection
        monitor.stop()
    }

    @Test
    fun `stop calls stopCarConnectionMonitor`() {
        monitor.start()
        monitor.stop()
        verify { monitor["stopCarConnectionMonitor"]() }
    }

    // ========================================================================
    // Car connection — observer cleanup via stopCarConnectionMonitor
    // ========================================================================

    @Test
    fun `stopCarConnectionMonitor removes observer and clears fields`() {
        val mockLiveData = mockk<LiveData<Int>>(relaxed = true)
        val mockObserver = mockk<Observer<Int>>()
        val mockCarConn = mockk<CarConnection> {
            every { type } returns mockLiveData
        }
        setField(monitor, "carConnection", mockCarConn)
        setField(monitor, "carConnectionObserver", mockObserver)

        // Allow real stopCarConnectionMonitor for this test
        every { monitor["stopCarConnectionMonitor"]() } answers { callOriginal() }

        monitor.stop()

        verify { mockLiveData.removeObserver(mockObserver) }
        assertNull(getField(monitor, "carConnection"))
        assertNull(getField(monitor, "carConnectionObserver"))
    }

    @Test
    fun `stopCarConnectionMonitor skips when observer is null`() {
        val mockCarConn = mockk<CarConnection>(relaxed = true)
        setField(monitor, "carConnection", mockCarConn)
        // carConnectionObserver is null

        every { monitor["stopCarConnectionMonitor"]() } answers { callOriginal() }

        monitor.stop()

        // removeObserver should not be called because observer was null
        verify(exactly = 0) { mockCarConn.type }
    }

    @Test
    fun `stopCarConnectionMonitor skips when connection is null`() {
        val mockObserver = mockk<Observer<Int>>()
        setField(monitor, "carConnectionObserver", mockObserver)
        // carConnection is null

        every { monitor["stopCarConnectionMonitor"]() } answers { callOriginal() }

        monitor.stop()

        // Nothing was posted to the main looper, because there is no LiveData to remove from.
        verify(exactly = 0) { mockHandler.post(any()) }
    }

    // ========================================================================
    // Helpers
    // ========================================================================

    private fun createMonitor(): ConditionMonitor {
        val unsafeClass = Class.forName("sun.misc.Unsafe")
        val unsafeField = unsafeClass.getDeclaredField("theUnsafe")
        unsafeField.isAccessible = true
        val unsafe = unsafeField.get(null)
        val raw = unsafeClass.getMethod("allocateInstance", Class::class.java)
            .invoke(unsafe, ConditionMonitor::class.java) as ConditionMonitor

        val spy = spyk(raw, recordPrivateCalls = true)
        setField(spy, "context", mockContext)
        setField(spy, "networkMonitor", mockNetworkMonitor)
        setField(spy, "deviceInfoHelper", DeviceInfoHelper(mockContext))
        setField(spy, "profileManager", mockProfileManager)
        setField(spy, "mainHandler", mockHandler)
        setField(spy, "bluetoothMonitor", BluetoothDeviceMonitor(mockContext) { mockProfileManager.onBluetoothDevicesChanged(it) })

        // Stub car connection methods — CarConnection cannot be constructed in unit tests
        // because CarConnectionTypeLiveData's static initializer uses Uri.Builder which
        // returns null in the Android test stub environment.
        every { spy["startCarConnectionMonitor"]() } returns Unit
        every { spy["stopCarConnectionMonitor"]() } returns Unit

        return spy
    }

    private fun mockBattery(plugged: Boolean, status: Int = BatteryManager.BATTERY_STATUS_UNKNOWN) {
        val batteryIntent = mockk<Intent>(relaxed = true) {
            every { getIntExtra(BatteryManager.EXTRA_STATUS, any()) } returns status
            every { getIntExtra(BatteryManager.EXTRA_PLUGGED, any()) } returns if (plugged) BatteryManager.BATTERY_PLUGGED_AC else 0
        }
        every { mockContext.registerReceiver(isNull(), any<IntentFilter>()) } returns batteryIntent
    }

    private fun setField(obj: Any, name: String, value: Any?) {
        val field = ConditionMonitor::class.java.getDeclaredField(name)
        field.isAccessible = true
        field.set(obj, value)
    }

    private fun getField(obj: Any, name: String): Any? {
        val field = ConditionMonitor::class.java.getDeclaredField(name)
        field.isAccessible = true
        return field.get(obj)
    }
}
