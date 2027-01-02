/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.service

import android.location.Location
import com.Colota.data.ProfileHelper
import com.Colota.location.LocationAccuracy
import com.Colota.util.AppLogger
import io.mockk.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ProfileManagerTest {

    private lateinit var profileHelper: ProfileHelper
    private lateinit var testScope: TestScope
    // Fix timestamps are wall-clock, so a run reads more clearly from a non-zero base.
    private val t0 = 1_000_000L
    private var switchedInterval: Long = 0
    private var switchedDistance: Float = 0f
    private var switchedSyncInterval: Int = 0
    private var switchedProfileName: String? = null
    private var switchedAccuracyThreshold: Float? = null
    private var switchCount = 0
    private var lastStationaryCallback: Boolean? = null

    private fun createManager(scope: CoroutineScope = testScope): ProfileManager {
        lateinit var manager: ProfileManager
        manager = ProfileManager(
            profileHelper, scope,
            onConfigSwitch = { config ->
                switchedInterval = config.interval
                switchedDistance = config.distance
                switchedSyncInterval = config.syncInterval
                switchedProfileName = manager.getActiveProfileName()
                switchedAccuracyThreshold = config.accuracyThreshold
                switchCount++
            },
            onStationaryChanged = { stationary ->
                lastStationaryCallback = stationary
            }
        )
        return manager
    }

    private fun chargingProfile(
        id: Int = 1,
        name: String = "Charging",
        intervalMs: Long = 10000,
        priority: Int = 10,
        deactivationDelay: Int = 60,
        activationDelay: Int = 0
    ) = ProfileHelper.CachedProfile(
        id = id,
        name = name,
        intervalMs = intervalMs,
        minUpdateDistance = 0f,
        syncIntervalSeconds = 0,
        priority = priority,
        conditionType = ProfileConstants.CONDITION_CHARGING,
        speedThreshold = null,
        deactivationDelaySeconds = deactivationDelay,
        activationDelaySeconds = activationDelay
    )

    private fun carModeProfile(
        id: Int = 2,
        name: String = "Car Mode",
        intervalMs: Long = 3000,
        priority: Int = 20,
        activationDelay: Int = 0
    ) = ProfileHelper.CachedProfile(
        id = id,
        name = name,
        intervalMs = intervalMs,
        minUpdateDistance = 5f,
        syncIntervalSeconds = 60,
        priority = priority,
        conditionType = ProfileConstants.CONDITION_ANDROID_AUTO,
        speedThreshold = null,
        deactivationDelaySeconds = 30,
        activationDelaySeconds = activationDelay
    )

    private fun speedAboveProfile(
        id: Int = 3,
        threshold: Float = 13.89f, // ~50 km/h
        priority: Int = 15,
        activationDelay: Int = 0
    ) = ProfileHelper.CachedProfile(
        id = id,
        name = "Fast",
        intervalMs = 2000,
        minUpdateDistance = 10f,
        syncIntervalSeconds = 0,
        priority = priority,
        conditionType = ProfileConstants.CONDITION_SPEED_ABOVE,
        speedThreshold = threshold,
        deactivationDelaySeconds = 30,
        activationDelaySeconds = activationDelay
    )

    private fun speedBelowProfile(
        id: Int = 4,
        threshold: Float = 5.56f, // ~20 km/h
        priority: Int = 5,
        activationDelay: Int = 0
    ) = ProfileHelper.CachedProfile(
        id = id,
        name = "Slow",
        intervalMs = 15000,
        minUpdateDistance = 0f,
        syncIntervalSeconds = 300,
        priority = priority,
        conditionType = ProfileConstants.CONDITION_SPEED_BELOW,
        speedThreshold = threshold,
        deactivationDelaySeconds = 60,
        activationDelaySeconds = activationDelay
    )

    private fun wifiAnyProfile(
        id: Int = 5,
        priority: Int = 10,
        deactivationDelay: Int = 60,
        activationDelay: Int = 0
    ) = ProfileHelper.CachedProfile(
        id = id,
        name = "Wi-Fi",
        intervalMs = 30000,
        minUpdateDistance = 5f,
        syncIntervalSeconds = 0,
        priority = priority,
        conditionType = ProfileConstants.CONDITION_WIFI_ANY,
        speedThreshold = null,
        deactivationDelaySeconds = deactivationDelay,
        activationDelaySeconds = activationDelay
    )

    private fun wifiSsidProfile(
        id: Int = 6,
        ssid: String = "HomeNet",
        priority: Int = 15,
        deactivationDelay: Int = 60,
        activationDelay: Int = 0
    ) = ProfileHelper.CachedProfile(
        id = id,
        name = "Home",
        intervalMs = 60000,
        minUpdateDistance = 10f,
        syncIntervalSeconds = 300,
        priority = priority,
        conditionType = ProfileConstants.CONDITION_WIFI_SSID,
        speedThreshold = null,
        wifiSsid = ssid,
        deactivationDelaySeconds = deactivationDelay,
        activationDelaySeconds = activationDelay
    )

    private fun bluetoothProfile(
        id: Int = 7,
        address: String? = "AA:BB:CC:DD:EE:FF",
        priority: Int = 20,
        deactivationDelay: Int = 60,
        activationDelay: Int = 0
    ) = ProfileHelper.CachedProfile(
        id = id,
        name = "Car",
        intervalMs = 5000,
        minUpdateDistance = 0f,
        syncIntervalSeconds = 60,
        priority = priority,
        conditionType = ProfileConstants.CONDITION_BLUETOOTH_DEVICE,
        speedThreshold = null,
        bluetoothAddress = address,
        deactivationDelaySeconds = deactivationDelay,
        activationDelaySeconds = activationDelay
    )

    private fun mockLocation(speed: Float, hasSpeed: Boolean = true, timeMs: Long = t0, accuracy: Float = 5f): Location {
        return mockk {
            every { this@mockk.accuracy } returns accuracy
            every { this@mockk.speed } returns speed
            every { this@mockk.hasSpeed() } returns hasSpeed
            every { time } returns timeMs
            every { latitude } returns 52.52
            every { longitude } returns 13.405
        }
    }

    /** Feeds sub-threshold fixes 6s apart until the run spans [spanMs]. */
    private fun feedStillRun(
        manager: ProfileManager,
        spanMs: Long = 60_000L,
        startAtMs: Long = t0,
        speed: Float = 0.1f,
        hasSpeed: Boolean = true
    ): Long {
        var t = startAtMs
        manager.onLocationUpdate(mockLocation(speed, hasSpeed, t))
        while (t - startAtMs < spanMs) {
            t += 6_000L
            manager.onLocationUpdate(mockLocation(speed, hasSpeed, t))
        }
        return t
    }

    @Before
    fun setup() {
        testScope = TestScope()
        Dispatchers.setMain(StandardTestDispatcher(testScope.testScheduler))
        profileHelper = mockk(relaxed = true)
        switchCount = 0
        switchedInterval = 0
        switchedDistance = 0f
        switchedSyncInterval = 0
        switchedProfileName = null
        switchedAccuracyThreshold = null
        lastStationaryCallback = null

        mockkObject(com.Colota.bridge.LocationServiceModule)
        every { com.Colota.bridge.LocationServiceModule.sendProfileSwitchEvent(any(), any()) } returns true

        mockkObject(AppLogger)
        every { AppLogger.d(any(), any()) } just Runs
        every { AppLogger.i(any(), any()) } just Runs
        every { AppLogger.w(any(), any()) } just Runs
        every { AppLogger.e(any(), any(), any()) } just Runs
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
        unmockkObject(AppLogger)
        unmockkObject(com.Colota.bridge.LocationServiceModule)
    }

    // --- Charging condition ---

    @Test
    fun `activates charging profile when charging starts`() = runTest {
        val profile = chargingProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.onChargingStateChanged(true)

        assertEquals("Charging", switchedProfileName)
        assertEquals(10000L, switchedInterval)
        assertEquals(1, switchCount)
    }

    @Test
    fun `does not activate charging profile when not charging`() = runTest {
        val profile = chargingProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.onChargingStateChanged(false)

        assertEquals(0, switchCount)
    }

    // --- Accuracy threshold ---

    @Test
    fun `activating a profile hands the service its accuracy threshold`() = runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(chargingProfile().copy(accuracyThreshold = 200f))

        createManager().onChargingStateChanged(true)

        assertEquals(200f, switchedAccuracyThreshold)
    }

    @Test
    fun `deactivating hands the service no threshold, so the global accuracy filter applies again`() = testScope.runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(
            chargingProfile(deactivationDelay = 0).copy(accuracyThreshold = 200f)
        )
        val manager = createManager()
        manager.onChargingStateChanged(true)
        assertEquals(200f, switchedAccuracyThreshold)

        manager.onChargingStateChanged(false)
        advanceTimeBy(1_000)

        assertNull(switchedProfileName)
        assertNull(switchedAccuracyThreshold)
    }

    // --- Car mode condition ---

    @Test
    fun `activates car mode profile when car mode enabled`() = runTest {
        val profile = carModeProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.onCarModeStateChanged(true)

        assertEquals("Car Mode", switchedProfileName)
        assertEquals(3000L, switchedInterval)
    }

    // --- Wi-Fi conditions ---

    @Test
    fun `activates wifi any profile while connected to wifi`() = runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(wifiAnyProfile())

        val manager = createManager()
        manager.onWifiStateChanged(connected = true, ssid = "")

        assertEquals("Wi-Fi", switchedProfileName)
        assertEquals(30000L, switchedInterval)
    }

    @Test
    fun `does not activate wifi any profile without wifi`() = runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(wifiAnyProfile())

        val manager = createManager()
        manager.onWifiStateChanged(connected = false, ssid = "")

        assertNull(switchedProfileName)
    }

    @Test
    fun `activates wifi ssid profile on a case-insensitive match`() = runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(wifiSsidProfile(ssid = "HomeNet"))

        val manager = createManager()
        manager.onWifiStateChanged(connected = true, ssid = "homenet")

        assertEquals("Home", switchedProfileName)
        assertEquals(60000L, switchedInterval)
    }

    @Test
    fun `does not activate wifi ssid profile on another network or before the SSID arrives`() = runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(wifiSsidProfile(ssid = "HomeNet"))

        val manager = createManager()
        manager.onWifiStateChanged(connected = true, ssid = "WorkNet")
        assertNull(switchedProfileName)

        manager.onWifiStateChanged(connected = true, ssid = "")
        assertNull(switchedProfileName)

        manager.onWifiStateChanged(connected = false, ssid = "HomeNet")
        assertNull(switchedProfileName)
    }

    @Test
    fun `a profile without an SSID never matches`() = runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(wifiSsidProfile(ssid = ""))

        val manager = createManager()
        manager.onWifiStateChanged(connected = true, ssid = "")

        assertNull(switchedProfileName)
    }

    @Test
    fun `deactivates the wifi profile after its deactivation delay when the network drops`() = testScope.runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(wifiSsidProfile(deactivationDelay = 30))

        val manager = createManager()
        manager.defaultInterval = 5000L
        manager.defaultDistance = 0f
        manager.defaultSyncInterval = 0

        manager.onWifiStateChanged(connected = true, ssid = "HomeNet")
        assertEquals("Home", switchedProfileName)

        manager.onWifiStateChanged(connected = false, ssid = "")
        assertEquals("Home", switchedProfileName)

        advanceTimeBy(31_000)

        assertNull(switchedProfileName)
        assertEquals(5000L, switchedInterval)
    }

    @Test
    fun `an active named-network profile deactivates when the SSID goes blank`() = testScope.runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(wifiSsidProfile(deactivationDelay = 0))

        val manager = createManager()
        manager.defaultInterval = 5000L
        manager.onWifiStateChanged(connected = true, ssid = "HomeNet")
        assertEquals("Home", switchedProfileName)

        // A blank name means Location off or an unreadable network, so the condition cannot hold.
        manager.onWifiStateChanged(connected = true, ssid = "")
        advanceTimeBy(1_000)

        assertNull(switchedProfileName)
    }

    @Test
    fun `an active named-network profile drops when another network is reported`() = testScope.runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(wifiSsidProfile(deactivationDelay = 0))

        val manager = createManager()
        manager.defaultInterval = 5000L
        manager.onWifiStateChanged(connected = true, ssid = "HomeNet")
        assertEquals("Home", switchedProfileName)

        manager.onWifiStateChanged(connected = true, ssid = "WorkNet")
        advanceTimeBy(1_000)

        assertNull(switchedProfileName)
    }

    // --- Bluetooth condition ---

    @Test
    fun `activates the bluetooth profile while its device is connected`() = runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(bluetoothProfile())

        val manager = createManager()
        manager.onBluetoothDevicesChanged(setOf("11:22:33:44:55:66", "AA:BB:CC:DD:EE:FF"))

        assertEquals("Car", switchedProfileName)
        assertEquals(5000L, switchedInterval)
    }

    @Test
    fun `matches a stored lowercase address against the uppercase connected set`() = runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(bluetoothProfile(address = "aa:bb:cc:dd:ee:ff"))

        val manager = createManager()
        manager.onBluetoothDevicesChanged(setOf("AA:BB:CC:DD:EE:FF"))

        assertEquals("Car", switchedProfileName)
    }

    @Test
    fun `does not activate the bluetooth profile for another device or none`() = runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(bluetoothProfile())

        val manager = createManager()
        manager.onBluetoothDevicesChanged(setOf("11:22:33:44:55:66"))
        assertNull(switchedProfileName)

        manager.onBluetoothDevicesChanged(emptySet())
        assertNull(switchedProfileName)
    }

    @Test
    fun `a bluetooth profile without an address never matches`() = runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(bluetoothProfile(address = null))

        val manager = createManager()
        manager.onBluetoothDevicesChanged(setOf("AA:BB:CC:DD:EE:FF"))

        assertNull(switchedProfileName)
    }

    @Test
    fun `deactivates the bluetooth profile after its deactivation delay when the device disconnects`() = testScope.runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(bluetoothProfile(deactivationDelay = 30))

        val manager = createManager()
        manager.defaultInterval = 10000L
        manager.defaultDistance = 0f
        manager.defaultSyncInterval = 0

        manager.onBluetoothDevicesChanged(setOf("AA:BB:CC:DD:EE:FF"))
        assertEquals("Car", switchedProfileName)

        manager.onBluetoothDevicesChanged(emptySet())
        assertEquals("Car", switchedProfileName)

        advanceTimeBy(31_000)

        assertNull(switchedProfileName)
        assertEquals(10000L, switchedInterval)
    }

    // --- Speed conditions ---

    @Test
    fun `activates speed above profile when average speed exceeds threshold`() = runTest {
        val profile = speedAboveProfile(threshold = 10f)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // Feed enough speed samples to fill buffer
        repeat(ProfileConstants.SPEED_BUFFER_SIZE) {
            manager.onLocationUpdate(mockLocation(15f))
        }

        assertEquals("Fast", switchedProfileName)
    }

    @Test
    fun `does not activate speed above profile when speed is below threshold`() = runTest {
        val profile = speedAboveProfile(threshold = 20f)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        repeat(ProfileConstants.SPEED_BUFFER_SIZE) {
            manager.onLocationUpdate(mockLocation(10f))
        }

        assertNull(switchedProfileName)
    }

    @Test
    fun `activates speed below profile when speed is under threshold`() = runTest {
        val profile = speedBelowProfile(threshold = 10f)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        repeat(ProfileConstants.SPEED_BUFFER_SIZE) {
            manager.onLocationUpdate(mockLocation(5f))
        }

        assertEquals("Slow", switchedProfileName)
    }

    @Test
    fun `speed buffer ignores locations without speed`() = runTest {
        val profile = speedAboveProfile(threshold = 10f)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // Feed locations without speed — should not trigger
        repeat(ProfileConstants.SPEED_BUFFER_SIZE) {
            manager.onLocationUpdate(mockLocation(0f, hasSpeed = false))
        }

        assertNull(switchedProfileName)
    }

    @Test
    fun `speed buffer uses rolling average`() = runTest {
        val profile = speedAboveProfile(threshold = 10f)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // Buffer size is 5, fill with 5 speeds: [5, 5, 5, 20, 20] = avg 11
        manager.onLocationUpdate(mockLocation(5f))
        manager.onLocationUpdate(mockLocation(5f))
        manager.onLocationUpdate(mockLocation(5f))
        manager.onLocationUpdate(mockLocation(20f))
        manager.onLocationUpdate(mockLocation(20f))

        assertEquals("Fast", switchedProfileName)
    }

    // --- Speed profiles with a looser accuracy filter ---

    /** The global filter at 20 m; Normal keeps it, High speed takes fixes up to 1500 m. */
    private fun trainSetup(): ProfileManager {
        val normal = speedAboveProfile(id = 3, threshold = 0.55f, priority = 5).copy(name = "Normal")
        val highSpeed = speedAboveProfile(id = 6, threshold = 19.4f, priority = 15).copy(name = "High speed", accuracyThreshold = 1500f)
        every { profileHelper.getEnabledProfiles() } returns listOf(highSpeed, normal)
        return createManager().apply { defaultAccuracyThreshold = 20f }
    }

    @Test
    fun `a speed profile with a looser filter switches on the chip speeds of fixes only its own filter accepts`() = testScope.runTest {
        val manager = trainSetup()
        repeat(5) { manager.onLocationUpdate(mockLocation(1.5f, accuracy = 5f)) }
        assertEquals("Normal", switchedProfileName)

        repeat(5) { manager.onLooserFix(150f, 33f) }

        assertEquals("High speed", switchedProfileName)
    }

    @Test
    fun `fixes only a looser speed profile accepts leave the speeds every other profile judges on alone`() = testScope.runTest {
        val fast = speedAboveProfile(threshold = 10f)
        every { profileHelper.getEnabledProfiles() } returns listOf(fast)
        val manager = createManager().apply { defaultAccuracyThreshold = 20f }

        repeat(5) { manager.onLooserFix(150f, 33f) }

        assertNull(switchedProfileName)
    }

    @Test
    fun `a looser speed profile takes fixes up to its own filter, not up to another one's`() = testScope.runTest {
        val wide = speedAboveProfile(id = 6, threshold = 19.4f, priority = 5).copy(name = "Wide", accuracyThreshold = 1500f)
        val narrow = speedAboveProfile(id = 7, threshold = 19.4f, priority = 15).copy(name = "Narrow", accuracyThreshold = 100f)
        every { profileHelper.getEnabledProfiles() } returns listOf(narrow, wide)
        val manager = createManager().apply { defaultAccuracyThreshold = 20f }

        manager.onLooserFix(1501f, 33f)
        assertNull(switchedProfileName)

        manager.onLooserFix(500f, 33f)
        assertEquals("Wide", switchedProfileName)

        manager.onLooserFix(100f, 33f)
        assertEquals("Narrow", switchedProfileName)
    }

    @Test
    fun `a slower-than profile with a looser filter also switches on the fixes only it accepts`() = testScope.runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(speedBelowProfile(threshold = 10f).copy(name = "Slow", accuracyThreshold = 1500f))
        val manager = createManager().apply { defaultAccuracyThreshold = 20f }

        manager.onLooserFix(150f, 3f)

        assertEquals("Slow", switchedProfileName)
    }

    @Test
    fun `with the global filter off no fix is dropped, so no profile counts as looser`() = testScope.runTest {
        val manager = trainSetup().apply { defaultAccuracyThreshold = null }

        repeat(5) { manager.onLooserFix(150f, 33f) }

        assertNull(switchedProfileName)
    }

    @Test
    fun `an active speed profile edited to a looser filter stays active until a fix says otherwise`() = testScope.runTest {
        val fast = speedAboveProfile(id = 6, threshold = 19.4f).copy(name = "High speed", accuracyThreshold = 10f, deactivationDelaySeconds = 0)
        every { profileHelper.getEnabledProfiles() } returns listOf(fast)
        val manager = createManager().apply { defaultAccuracyThreshold = 20f }
        repeat(5) { manager.onLocationUpdate(mockLocation(33f, accuracy = 5f)) }

        every { profileHelper.getEnabledProfiles() } returns listOf(fast.copy(accuracyThreshold = 1500f))
        manager.evaluate()
        advanceTimeBy(1)
        assertEquals("High speed", manager.getActiveProfileName())

        manager.onLooserFix(150f, 0f)
        advanceTimeBy(1)
        assertEquals("High speed", manager.getActiveProfileName())

        repeat(4) { manager.onLooserFix(150f, 0f) }
        advanceTimeBy(1)
        assertNull(manager.getActiveProfileName())
    }

    @Test
    fun `a looser speed profile still judges on the speeds of the fixes the global filter passes, fallback ones included`() = testScope.runTest {
        val manager = trainSetup()
        repeat(5) { manager.onLooserFix(150f, 0f) }

        repeat(5) { manager.onLocationUpdate(mockLocation(33f, accuracy = 5f)) }

        assertEquals("High speed", switchedProfileName)
    }

    @Test
    fun `a speed profile that stops being looser drops its own speeds, so an edit back starts from the global ones`() = testScope.runTest {
        val manager = trainSetup()
        repeat(5) { manager.onLooserFix(150f, 33f) }
        assertEquals("High speed", switchedProfileName)
        val highSpeed = profileHelper.getEnabledProfiles().first()

        every { profileHelper.getEnabledProfiles() } returns listOf(highSpeed.copy(accuracyThreshold = 10f))
        manager.onLocationUpdate(mockLocation(1.5f, accuracy = 5f))
        every { profileHelper.getEnabledProfiles() } returns listOf(highSpeed)
        manager.onLooserFix(150f, 1.5f)
        advanceTimeBy(30_001)

        assertNull(switchedProfileName)
    }

    @Test
    fun `entering a pause zone also clears the looser speed profiles' speeds`() = testScope.runTest {
        val manager = trainSetup()
        repeat(5) { manager.onLooserFix(150f, 33f) }
        assertEquals("High speed", switchedProfileName)

        manager.clearSpeedBuffer()
        advanceTimeBy(30_001)

        assertNull(switchedProfileName)
    }

    // --- Priority ---

    @Test
    fun `highest priority profile wins when multiple match`() = runTest {
        val lowPriority = chargingProfile(id = 1, name = "Low", priority = 5)
        val highPriority = chargingProfile(id = 2, name = "High", priority = 20)
        // getEnabledProfiles returns sorted by priority DESC
        every { profileHelper.getEnabledProfiles() } returns listOf(highPriority, lowPriority)

        val manager = createManager()
        manager.onChargingStateChanged(true)

        assertEquals("High", switchedProfileName)
    }

    /**
     * several "speed above" bands match at once (a lower threshold matches every
     * higher speed). With priorities ascending with the threshold, the most-specific band
     * (highest threshold still below the current speed) must win at every speed.
     */
    @Test
    fun `monotonic priorities select the most specific speed band`() = runTest {
        fun band(id: Int, kmh: Int, priority: Int) = ProfileHelper.CachedProfile(
            id = id,
            name = "above $kmh",
            intervalMs = 1000L * id,
            minUpdateDistance = 0f,
            syncIntervalSeconds = 0,
            priority = priority,
            conditionType = ProfileConstants.CONDITION_SPEED_ABOVE,
            speedThreshold = kmh / 3.6f, // km/h -> m/s
            deactivationDelaySeconds = 60,
            activationDelaySeconds = 0
        )
        // getEnabledProfiles returns sorted by priority DESC (as the SQL query does)
        every { profileHelper.getEnabledProfiles() } returns listOf(
            band(6, 100, 60),
            band(5, 50, 50),
            band(4, 30, 40),
            band(3, 10, 30),
            band(2, 5, 20),
            band(1, 3, 10),
        )

        val manager = createManager()

        // speed in m/s (km/h in comment) -> expected winning band
        val cases = listOf(
            1.0f to "above 3",     // 3.6 km/h
            2.0f to "above 5",     // 7.2 km/h
            5.0f to "above 10",    // 18 km/h
            9.72f to "above 30",   // 35 km/h
            16.67f to "above 50",  // 60 km/h
            33.33f to "above 100", // 120 km/h
        )

        for ((speed, expected) in cases) {
            // Fill the 5-slot rolling buffer so the average equals this speed exactly
            repeat(ProfileConstants.SPEED_BUFFER_SIZE) {
                manager.onLocationUpdate(mockLocation(speed))
            }
            assertEquals("at $speed m/s", expected, switchedProfileName)
        }
    }

    // --- Deactivation delay ---

    @Test
    fun `schedules deactivation when condition stops matching`() = testScope.runTest {
        val profile = chargingProfile(deactivationDelay = 30)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.defaultInterval = 5000L
        manager.defaultDistance = 0f
        manager.defaultSyncInterval = 0

        // Activate
        manager.onChargingStateChanged(true)
        assertEquals("Charging", switchedProfileName)
        val activateCount = switchCount

        // Stop charging — should NOT immediately deactivate
        manager.onChargingStateChanged(false)
        assertEquals(activateCount, switchCount)

        // Advance past deactivation delay
        advanceTimeBy(31_000)

        // Now should have reverted to defaults
        assertNull(switchedProfileName)
        assertEquals(5000L, switchedInterval)
    }

    @Test
    fun `cancels deactivation when condition matches again`() = testScope.runTest {
        val profile = chargingProfile(deactivationDelay = 60)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.defaultInterval = 5000L

        // Activate
        manager.onChargingStateChanged(true)
        val countAfterActivate = switchCount

        // Stop charging
        manager.onChargingStateChanged(false)

        // Start charging again before deactivation delay
        advanceTimeBy(10_000)
        manager.onChargingStateChanged(true)

        // Wait past original delay
        advanceTimeBy(60_000)

        // Should still be on the charging profile (no deactivation happened)
        assertEquals("Charging", switchedProfileName)
    }

    // --- Activation delay ---

    @Test
    fun `activates immediately when activation delay is zero`() = runTest {
        val profile = chargingProfile(activationDelay = 0)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.onChargingStateChanged(true)

        assertEquals("Charging", switchedProfileName)
        assertEquals(1, switchCount)
    }

    @Test
    fun `does not activate until activation delay elapses`() = testScope.runTest {
        val profile = chargingProfile(activationDelay = 10)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // Condition starts matching — profile must NOT apply yet
        manager.onChargingStateChanged(true)
        assertNull(switchedProfileName)
        assertEquals(0, switchCount)

        // Still within the delay window
        advanceTimeBy(9_000)
        assertNull(switchedProfileName)

        // Past the delay — now it applies
        advanceTimeBy(2_000)
        assertEquals("Charging", switchedProfileName)
        assertEquals(1, switchCount)
    }

    @Test
    fun `delayed switches run on the main thread whatever thread the scope uses`() = testScope.runTest {
        // A switch restarts the location stream and can change pause state, which belongs to the main thread.
        // Only the main dispatcher follows the virtual clock here, so a switch from an IO thread would not be seen.
        val ioScope = CoroutineScope(Dispatchers.IO)
        every { profileHelper.getEnabledProfiles() } returns listOf(chargingProfile(activationDelay = 60, deactivationDelay = 60))
        val manager = createManager(ioScope)

        manager.onChargingStateChanged(true)
        advanceTimeBy(60_001)
        assertEquals("Charging", switchedProfileName)

        manager.onChargingStateChanged(false)
        advanceTimeBy(60_001)
        assertNull(switchedProfileName)
        assertEquals(2, switchCount)
        ioScope.cancel()
    }

    @Test
    fun `cancels pending activation when condition stops before delay elapses`() = testScope.runTest {
        val profile = chargingProfile(activationDelay = 30)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // Transient spike: condition matches then drops within the delay
        manager.onChargingStateChanged(true)
        advanceTimeBy(10_000)
        manager.onChargingStateChanged(false)

        // Well past the original delay — must never have activated
        advanceTimeBy(60_000)
        assertNull(switchedProfileName)
        assertEquals(0, switchCount)
    }

    @Test
    fun `higher priority profile replaces a pending activation`() = testScope.runTest {
        val charging = chargingProfile(id = 1, priority = 5, activationDelay = 30)
        val carMode = carModeProfile(id = 2, priority = 20, activationDelay = 5)
        every { profileHelper.getEnabledProfiles() } returns listOf(carMode, charging)

        val manager = createManager()

        // Charging starts -> charging activation pending (30s)
        manager.onChargingStateChanged(true)
        advanceTimeBy(10_000)
        assertNull(switchedProfileName)

        // Car mode (higher priority) starts -> its 5s activation replaces the pending charging one
        manager.onCarModeStateChanged(true)
        advanceTimeBy(6_000)
        assertEquals("Car Mode", switchedProfileName)
        assertEquals(1, switchCount)

        // The superseded charging activation must never fire
        advanceTimeBy(60_000)
        assertEquals("Car Mode", switchedProfileName)
        assertEquals(1, switchCount)
    }

    @Test
    fun `pending activation does not fire if profile is disabled during the delay`() = testScope.runTest {
        val profile = chargingProfile(activationDelay = 30)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.onChargingStateChanged(true)
        advanceTimeBy(10_000)

        // Profile disabled mid-delay
        every { profileHelper.getEnabledProfiles() } returns emptyList()
        manager.invalidateProfiles()
        manager.evaluate()

        advanceTimeBy(60_000)
        assertNull(switchedProfileName)
        assertEquals(0, switchCount)
    }

    @Test
    fun `active profile is retained while a higher-priority activation is pending and then cancelled`() = testScope.runTest {
        val charging = chargingProfile(id = 1, priority = 5, activationDelay = 0)
        val carMode = carModeProfile(id = 2, priority = 20, activationDelay = 30)
        every { profileHelper.getEnabledProfiles() } returns listOf(carMode, charging)

        val manager = createManager()

        // Charging applies immediately (delay 0)
        manager.onChargingStateChanged(true)
        assertEquals("Charging", switchedProfileName)
        assertEquals(1, switchCount)

        // Car mode starts -> pending activation; charging stays applied during the wait
        manager.onCarModeStateChanged(true)
        advanceTimeBy(10_000)
        assertEquals("Charging", switchedProfileName)

        // Car mode drops before its delay -> charging remains the match, pending activation cancelled
        manager.onCarModeStateChanged(false)
        advanceTimeBy(60_000)
        assertEquals("Charging", switchedProfileName)
        assertEquals(1, switchCount)
    }

    @Test
    fun `repeated evaluation while the condition holds does not restart the activation timer`() = testScope.runTest {
        val profile = chargingProfile(activationDelay = 30)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // Condition starts matching -> 30s activation pending
        manager.onChargingStateChanged(true)

        // Re-evaluate repeatedly while the condition keeps holding (mimics the stream of
        // location updates / broadcasts in production). Each call must hit the already-pending
        // guard, NOT reset the timer — otherwise the profile would never activate under load.
        advanceTimeBy(10_000)
        manager.evaluate()
        advanceTimeBy(10_000)
        manager.evaluate()
        advanceTimeBy(9_000) // 29s elapsed — still inside the ORIGINAL window
        assertNull(switchedProfileName)

        // Crossing the original 30s deadline fires, proving the timer was never pushed out
        advanceTimeBy(2_000) // 31s elapsed
        assertEquals("Charging", switchedProfileName)
        assertEquals(1, switchCount)
    }

    // --- Config change detection ---

    @Test
    fun `reapplies config when same profile matches with different settings`() = runTest {
        val original = chargingProfile(intervalMs = 10000)
        every { profileHelper.getEnabledProfiles() } returns listOf(original)

        val manager = createManager()
        manager.onChargingStateChanged(true)
        assertEquals(10000L, switchedInterval)
        val countAfterActivate = switchCount

        // Profile updated with different interval
        val updated = chargingProfile(intervalMs = 5000)
        every { profileHelper.getEnabledProfiles() } returns listOf(updated)

        manager.invalidateProfiles()
        manager.evaluate()

        assertEquals(5000L, switchedInterval)
        assertTrue(switchCount > countAfterActivate)
    }

    @Test
    fun `activeConfig is the active profile's config, which a reload keeps over the global values`() = runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(chargingProfile(intervalMs = 10000))
        val manager = createManager()
        assertNull(manager.activeConfig())

        manager.onChargingStateChanged(true)

        val config = manager.activeConfig()!!
        assertEquals(10000L, config.interval)
        assertEquals(ProfileConstants.CONDITION_CHARGING, config.conditionType)
    }

    @Test
    fun `reapplies an edited accuracy threshold on the active profile, cleared included`() = runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(chargingProfile().copy(accuracyThreshold = 20f))
        val manager = createManager()
        manager.onChargingStateChanged(true)
        assertEquals(20f, switchedAccuracyThreshold)

        every { profileHelper.getEnabledProfiles() } returns listOf(chargingProfile().copy(accuracyThreshold = 200f))
        manager.invalidateProfiles()
        manager.evaluate()
        assertEquals(200f, switchedAccuracyThreshold)

        every { profileHelper.getEnabledProfiles() } returns listOf(chargingProfile())
        manager.invalidateProfiles()
        manager.evaluate()
        assertNull(switchedAccuracyThreshold)
        assertEquals("Charging", switchedProfileName)
    }

    @Test
    fun `does not reapply config when same profile matches with same settings`() = runTest {
        val profile = chargingProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.onChargingStateChanged(true)
        val countAfterActivate = switchCount

        // Re-evaluate with same profile
        manager.evaluate()

        assertEquals(countAfterActivate, switchCount)
    }

    // --- Empty profiles ---

    @Test
    fun `no activation when profiles list is empty`() = runTest {
        every { profileHelper.getEnabledProfiles() } returns emptyList()

        val manager = createManager()
        manager.onChargingStateChanged(true)

        assertEquals(0, switchCount)
    }

    @Test
    fun `getActiveProfileName returns null when no profile is active`() {
        every { profileHelper.getEnabledProfiles() } returns emptyList()
        val manager = createManager()
        assertNull(manager.getActiveProfileName())
    }

    @Test
    fun `getActiveProfileName returns name after activation`() {
        val profile = chargingProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.onChargingStateChanged(true)

        assertEquals("Charging", manager.getActiveProfileName())
    }

    // --- Profile switching ---

    @Test
    fun `switches from one profile to another when conditions change`() = runTest {
        val charging = chargingProfile(id = 1, priority = 10)
        val carMode = carModeProfile(id = 2, priority = 20)
        every { profileHelper.getEnabledProfiles() } returns listOf(carMode, charging)

        val manager = createManager()

        // Start charging — charging profile activates (car mode doesn't match)
        manager.onChargingStateChanged(true)
        assertEquals("Charging", switchedProfileName)

        // Enable car mode — higher priority car mode profile takes over
        manager.onCarModeStateChanged(true)
        assertEquals("Car Mode", switchedProfileName)
    }

    @Test
    fun `applies new tracking interval when switching between profiles`() = testScope.runTest {
        val charging = chargingProfile(id = 1, intervalMs = 10000, priority = 10)
        val carMode = carModeProfile(id = 2, intervalMs = 3000, priority = 20)
        every { profileHelper.getEnabledProfiles() } returns listOf(carMode, charging)

        val manager = createManager()

        // Activate charging profile - interval should be 10s
        manager.onChargingStateChanged(true)
        assertEquals("Charging", switchedProfileName)
        assertEquals(10000L, switchedInterval)

        // Enable car mode - higher priority takes over, interval switches to 3s
        manager.onCarModeStateChanged(true)
        assertEquals("Car Mode", switchedProfileName)
        assertEquals(3000L, switchedInterval)
        assertEquals(5f, switchedDistance, 0.01f)
        assertEquals(60, switchedSyncInterval)

        // Disable car mode - charging applies once car mode's deactivation delay has run
        manager.onCarModeStateChanged(false)
        advanceTimeBy(31_000)
        assertEquals("Charging", switchedProfileName)
        assertEquals(10000L, switchedInterval)
    }

    // --- Handing over to a lower-priority profile ---

    /** A deactivation delay exists to ride out a brief drop, so a lower match must not cut it short. */
    @Test
    fun `a lower-priority match waits out the active profile's deactivation delay`() = testScope.runTest {
        val charging = chargingProfile(id = 1, priority = 10)
        val carMode = carModeProfile(id = 2, priority = 20)
        every { profileHelper.getEnabledProfiles() } returns listOf(carMode, charging)

        val manager = createManager()
        manager.onChargingStateChanged(true)
        manager.onCarModeStateChanged(true)
        val switches = switchCount

        manager.onCarModeStateChanged(false)
        advanceTimeBy(29_000)
        assertEquals("Car Mode", switchedProfileName)
        assertEquals(switches, switchCount)

        advanceTimeBy(2_000)
        assertEquals("Charging", switchedProfileName)
        assertEquals("one switch, no defaults in between", switches + 1, switchCount)
    }

    /** Android Auto can end a moment before the cable comes out; the target is whatever matches when the delay ends. */
    @Test
    fun `the handover goes to what still matches when the delay ends`() = testScope.runTest {
        val charging = chargingProfile(id = 1, priority = 10)
        val carMode = carModeProfile(id = 2, priority = 20)
        every { profileHelper.getEnabledProfiles() } returns listOf(carMode, charging)

        val manager = createManager()
        manager.defaultInterval = 5000L
        manager.onChargingStateChanged(true)
        manager.onCarModeStateChanged(true)
        val switches = switchCount

        manager.onCarModeStateChanged(false)
        advanceTimeBy(1_000)
        manager.onChargingStateChanged(false)
        advanceTimeBy(30_000)

        assertNull(switchedProfileName)
        assertEquals(5000L, switchedInterval)
        assertEquals("Charging never applied", switches + 1, switchCount)
    }

    @Test
    fun `a higher-priority match still takes over at once during the delay`() = testScope.runTest {
        val charging = chargingProfile(id = 1, priority = 10)
        val carMode = carModeProfile(id = 2, priority = 20)
        val fast = speedAboveProfile(id = 3, threshold = 10f, priority = 30)
        every { profileHelper.getEnabledProfiles() } returns listOf(fast, carMode, charging)

        val manager = createManager()
        manager.onChargingStateChanged(true)
        manager.onCarModeStateChanged(true)
        manager.onCarModeStateChanged(false)

        repeat(ProfileConstants.SPEED_BUFFER_SIZE) {
            manager.onLocationUpdate(mockLocation(15f))
        }
        assertEquals("Fast", switchedProfileName)

        manager.clearSpeedBuffer()
        advanceTimeBy(29_000)
        assertEquals("Fast runs its own delay, not Car Mode's", "Fast", switchedProfileName)
        advanceTimeBy(2_000)
        assertEquals("Charging", switchedProfileName)
    }

    /** A higher profile that activates on its timer ends the old delay, so its own delay runs when it stops matching. */
    @Test
    fun `a higher profile activated by its timer gets its own deactivation delay`() = testScope.runTest {
        val charging = chargingProfile(id = 1, priority = 10)
        val carMode = carModeProfile(id = 2, priority = 20)
        val fast = speedAboveProfile(id = 3, threshold = 10f, priority = 30, activationDelay = 10)
        every { profileHelper.getEnabledProfiles() } returns listOf(fast, carMode, charging)

        val manager = createManager()
        manager.onChargingStateChanged(true)
        manager.onCarModeStateChanged(true)
        manager.onCarModeStateChanged(false)
        advanceTimeBy(1_000)
        repeat(ProfileConstants.SPEED_BUFFER_SIZE) {
            manager.onLocationUpdate(mockLocation(15f))
        }
        advanceTimeBy(11_000)
        assertEquals("Fast", switchedProfileName)

        manager.clearSpeedBuffer()
        advanceTimeBy(29_000)
        assertEquals("Fast", switchedProfileName)
        advanceTimeBy(2_000)
        assertEquals("Charging", switchedProfileName)
    }

    /** An activation delay counts continuous matching, so a timer from an earlier match must not carry over. */
    @Test
    fun `a higher profile that stops matching has to wait out its full activation delay again`() = testScope.runTest {
        val charging = chargingProfile(id = 1, priority = 10)
        val carMode = carModeProfile(id = 2, priority = 20)
        val fast = speedAboveProfile(id = 3, threshold = 10f, priority = 30, activationDelay = 10)
        every { profileHelper.getEnabledProfiles() } returns listOf(fast, carMode, charging)

        val manager = createManager()
        manager.onChargingStateChanged(true)
        manager.onCarModeStateChanged(true)
        manager.onCarModeStateChanged(false)
        repeat(ProfileConstants.SPEED_BUFFER_SIZE) {
            manager.onLocationUpdate(mockLocation(15f))
        }
        advanceTimeBy(2_000)
        manager.clearSpeedBuffer()
        advanceTimeBy(6_000)
        repeat(ProfileConstants.SPEED_BUFFER_SIZE) {
            manager.onLocationUpdate(mockLocation(15f))
        }

        advanceTimeBy(9_000)
        assertEquals("only 9s of the second match", "Car Mode", switchedProfileName)
        advanceTimeBy(2_000)
        assertEquals("Fast", switchedProfileName)
    }

    @Test
    fun `a flapping higher profile does not stretch the deactivation delay`() = testScope.runTest {
        val charging = chargingProfile(id = 1, priority = 10)
        val carMode = carModeProfile(id = 2, priority = 20)
        val fast = speedAboveProfile(id = 3, threshold = 10f, priority = 30, activationDelay = 10)
        every { profileHelper.getEnabledProfiles() } returns listOf(fast, carMode, charging)

        val manager = createManager()
        manager.onChargingStateChanged(true)
        manager.onCarModeStateChanged(true)
        manager.onCarModeStateChanged(false)
        repeat(5) {
            advanceTimeBy(1_000)
            repeat(ProfileConstants.SPEED_BUFFER_SIZE) {
                manager.onLocationUpdate(mockLocation(15f))
            }
            advanceTimeBy(4_000)
            manager.clearSpeedBuffer()
        }

        advanceTimeBy(4_000)
        assertEquals("Car Mode", switchedProfileName)
        advanceTimeBy(2_000)
        assertEquals("Car Mode's delay counts from when its own condition stopped", "Charging", switchedProfileName)
    }

    @Test
    fun `a ready lower profile that stops matching has to earn its activation delay again`() = testScope.runTest {
        val charging = chargingProfile(id = 1, priority = 10, activationDelay = 10)
        val carMode = carModeProfile(id = 2, priority = 20)
        every { profileHelper.getEnabledProfiles() } returns listOf(carMode, charging)

        val manager = createManager()
        manager.defaultInterval = 5000L
        manager.onCarModeStateChanged(true)
        manager.onChargingStateChanged(true)

        manager.onCarModeStateChanged(false)
        advanceTimeBy(12_000)
        manager.onChargingStateChanged(false)
        advanceTimeBy(13_000)
        manager.onChargingStateChanged(true)

        advanceTimeBy(6_000)
        assertNull("replugged 6s ago, not ready", switchedProfileName)
        advanceTimeBy(5_000)
        assertEquals("Charging", switchedProfileName)
    }

    @Test
    fun `a lower profile ready before the delay ends takes over when it ends`() = testScope.runTest {
        val charging = chargingProfile(id = 1, priority = 10, activationDelay = 10)
        val carMode = carModeProfile(id = 2, priority = 20)
        every { profileHelper.getEnabledProfiles() } returns listOf(carMode, charging)

        val manager = createManager()
        manager.onCarModeStateChanged(true)
        manager.onChargingStateChanged(true)
        val switches = switchCount

        manager.onCarModeStateChanged(false)
        advanceTimeBy(29_000)
        assertEquals("Car Mode", switchedProfileName)

        advanceTimeBy(2_000)
        assertEquals("Charging", switchedProfileName)
        assertEquals(switches + 1, switchCount)
    }

    /** The lower profile's activation delay starts when the active profile stops matching and runs alongside, not after. */
    @Test
    fun `a lower profile not yet ready follows the defaults on its own clock`() = testScope.runTest {
        val charging = chargingProfile(id = 1, priority = 10, activationDelay = 45)
        val carMode = carModeProfile(id = 2, priority = 20)
        every { profileHelper.getEnabledProfiles() } returns listOf(carMode, charging)

        val manager = createManager()
        manager.defaultInterval = 5000L
        manager.onCarModeStateChanged(true)
        manager.onChargingStateChanged(true)
        val switches = switchCount

        manager.onCarModeStateChanged(false)
        advanceTimeBy(31_000)
        assertNull(switchedProfileName)
        assertEquals(5000L, switchedInterval)

        advanceTimeBy(13_000)
        assertNull(switchedProfileName)

        advanceTimeBy(2_000)
        assertEquals("activation counted from 0s, not from 30s", "Charging", switchedProfileName)
        assertEquals(switches + 2, switchCount)
    }

    @Test
    fun `the active profile matching again cancels the handover`() = testScope.runTest {
        val charging = chargingProfile(id = 1, priority = 10, activationDelay = 10)
        val carMode = carModeProfile(id = 2, priority = 20)
        every { profileHelper.getEnabledProfiles() } returns listOf(carMode, charging)

        val manager = createManager()
        manager.onChargingStateChanged(true)
        manager.onCarModeStateChanged(true)
        val switches = switchCount

        manager.onCarModeStateChanged(false)
        advanceTimeBy(5_000)
        manager.onCarModeStateChanged(true)
        advanceTimeBy(60_000)

        assertEquals("Car Mode", switchedProfileName)
        assertEquals(switches, switchCount)
    }

    @Test
    fun `a zero deactivation delay hands over at once`() = testScope.runTest {
        val charging = chargingProfile(id = 1, priority = 10)
        val carMode = carModeProfile(id = 2, priority = 20).copy(deactivationDelaySeconds = 0)
        every { profileHelper.getEnabledProfiles() } returns listOf(carMode, charging)

        val manager = createManager()
        manager.onChargingStateChanged(true)
        manager.onCarModeStateChanged(true)
        val switches = switchCount

        manager.onCarModeStateChanged(false)
        assertEquals("Charging", switchedProfileName)
        assertEquals(switches + 1, switchCount)
    }

    @Test
    fun `a zero deactivation delay falls back to defaults while the lower profile is not ready`() = testScope.runTest {
        val charging = chargingProfile(id = 1, priority = 10, activationDelay = 10)
        val carMode = carModeProfile(id = 2, priority = 20).copy(deactivationDelaySeconds = 0)
        every { profileHelper.getEnabledProfiles() } returns listOf(carMode, charging)

        val manager = createManager()
        manager.defaultInterval = 5000L
        manager.onCarModeStateChanged(true)
        manager.onChargingStateChanged(true)

        manager.onCarModeStateChanged(false)
        assertNull(switchedProfileName)
        assertEquals(5000L, switchedInterval)

        advanceTimeBy(11_000)
        assertEquals("Charging", switchedProfileName)
    }

    // --- Immediate deactivation when profile disabled/deleted ---

    @Test
    fun `deactivates immediately when active profile is disabled`() = runTest {
        val profile = chargingProfile(deactivationDelay = 60)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.defaultInterval = 5000L
        manager.defaultDistance = 0f
        manager.defaultSyncInterval = 0

        // Activate
        manager.onChargingStateChanged(true)
        assertEquals("Charging", switchedProfileName)

        // Profile is disabled — getEnabledProfiles returns empty
        every { profileHelper.getEnabledProfiles() } returns emptyList()
        manager.invalidateProfiles()
        manager.evaluate()

        // Should deactivate immediately (no delay)
        assertNull(switchedProfileName)
        assertEquals(5000L, switchedInterval)
    }

    @Test
    fun `deactivates immediately when active profile is deleted`() = runTest {
        val profile = chargingProfile(id = 1, deactivationDelay = 60)
        val otherProfile = carModeProfile(id = 2, priority = 5)

        every { profileHelper.getEnabledProfiles() } returns listOf(profile, otherProfile)

        val manager = createManager()
        manager.defaultInterval = 5000L
        manager.defaultDistance = 0f
        manager.defaultSyncInterval = 0

        // Activate charging profile
        manager.onChargingStateChanged(true)
        assertEquals("Charging", switchedProfileName)

        // Profile 1 deleted — only profile 2 remains (but car mode not active)
        every { profileHelper.getEnabledProfiles() } returns listOf(otherProfile)
        manager.invalidateProfiles()
        manager.evaluate()

        // Should deactivate immediately to defaults
        assertNull(switchedProfileName)
        assertEquals(5000L, switchedInterval)
    }

    // --- Stationary condition ---

    private fun stationaryProfile(
        id: Int = 5,
        name: String = "Stationary",
        intervalMs: Long = 30000,
        priority: Int = 10,
        deactivationDelay: Int = 30,
        activationDelay: Int = 60
    ) = ProfileHelper.CachedProfile(
        id = id,
        name = name,
        intervalMs = intervalMs,
        minUpdateDistance = 0f,
        syncIntervalSeconds = 0,
        priority = priority,
        conditionType = ProfileConstants.CONDITION_STATIONARY,
        speedThreshold = null,
        deactivationDelaySeconds = deactivationDelay,
        activationDelaySeconds = activationDelay
    )

    @Test
    fun `activates stationary profile once the fixes span the window`() = testScope.runTest {
        val profile = stationaryProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // One fix cannot show a minute of stillness, however long the app then waits
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0))
        advanceTimeBy(60_000L + 100)
        assertEquals(0, switchCount)

        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0 + 30_000))
        assertEquals(0, switchCount)

        // The verdict lands on the fix that completes the window
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0 + 60_000))

        assertEquals("Stationary", switchedProfileName)
        assertEquals(30000L, switchedInterval)
    }

    @Test
    fun `stationary profile uses its activation delay as the detection timeout`() = testScope.runTest {
        val profile = stationaryProfile(activationDelay = 30)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // Not stationary before the configured 30s of fixes
        feedStillRun(manager, spanMs = 24_000)
        advanceTimeBy(60_000)
        assertNull(switchedProfileName)
        assertFalse(manager.isStationary)

        // Becomes stationary at its own window, not the built-in 60s
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0 + 30_000))
        assertEquals("Stationary", switchedProfileName)
        assertTrue(manager.isStationary)
    }

    @Test
    fun `stationary profile with zero activation delay activates immediately`() = testScope.runTest {
        val profile = stationaryProfile(activationDelay = 0)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // 0 = no stillness window, same as every other delay: the first still fix decides
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0))
        assertEquals("Stationary", switchedProfileName)
    }

    @Test
    fun `does not activate stationary profile when speed above threshold`() = testScope.runTest {
        val profile = stationaryProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        feedStillRun(manager, spanMs = 60_000, speed = 5f)
        advanceTimeBy(60_000L + 100)

        assertNull(switchedProfileName)
    }

    @Test
    fun `deactivates stationary profile when device starts moving`() = testScope.runTest {
        val profile = stationaryProfile(deactivationDelay = 10)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.defaultInterval = 5000L
        manager.defaultDistance = 0f
        manager.defaultSyncInterval = 0

        // Become stationary
        val stillUntil = feedStillRun(manager)
        assertEquals("Stationary", switchedProfileName)

        // Start moving
        manager.onLocationUpdate(mockLocation(5f, timeMs = stillUntil + 6_000))

        // Wait past deactivation delay
        advanceTimeBy(11_000)
        assertNull(switchedProfileName)
        assertEquals(5000L, switchedInterval)
    }

    @Test
    fun `stationary run restarts when speed goes above threshold`() = testScope.runTest {
        val profile = stationaryProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // 30s of stillness, half the window
        feedStillRun(manager, spanMs = 30_000)

        // One fix above the threshold discards it
        manager.onLocationUpdate(mockLocation(5f, timeMs = t0 + 36_000))

        // 54s of stillness after it is still short of a fresh window
        feedStillRun(manager, spanMs = 54_000, startAtMs = t0 + 42_000)

        assertNull(switchedProfileName)
        assertFalse(manager.isStationary)
    }

    @Test
    fun `treats missing speed as stationary`() = testScope.runTest {
        val profile = stationaryProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // Locations without speed data
        feedStillRun(manager, speed = 0f, hasSpeed = false)

        assertEquals("Stationary", switchedProfileName)
    }

    @Test
    fun `under balanced accuracy a speed-less fix does not count as stillness`() = testScope.runTest {
        // Balanced hands the stream speed-less network fixes; a missing speed is not proof of stillness
        val profile = stationaryProfile(activationDelay = 0)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.defaultAccuracyMode = LocationAccuracy.BALANCED

        manager.onLocationUpdate(mockLocation(0f, hasSpeed = false, timeMs = t0))
        assertNull(switchedProfileName)
        assertFalse(manager.isStationary)

        // A fix that carries a (real or fallback-derived) speed still decides
        manager.onLocationUpdate(mockLocation(0.1f, hasSpeed = true, timeMs = t0 + 6_000))
        assertEquals("Stationary", switchedProfileName)
        assertTrue(manager.isStationary)
    }

    @Test
    fun `high accuracy keeps treating a speed-less fix as stillness`() = testScope.runTest {
        val profile = stationaryProfile(activationDelay = 0)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.defaultAccuracyMode = LocationAccuracy.HIGH

        manager.onLocationUpdate(mockLocation(0f, hasSpeed = false, timeMs = t0))
        assertEquals("Stationary", switchedProfileName)
    }

    @Test
    fun `isStationary reflects current state`() = testScope.runTest {
        val profile = stationaryProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        assertFalse(manager.isStationary)

        val stillUntil = feedStillRun(manager)
        assertTrue(manager.isStationary)

        manager.onLocationUpdate(mockLocation(5f, timeMs = stillUntil + 6_000))
        assertFalse(manager.isStationary)
    }

    @Test
    fun `onStationaryChanged callback fires on state transitions`() = testScope.runTest {
        val profile = stationaryProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        val stillUntil = feedStillRun(manager)
        assertEquals(true, lastStationaryCallback)

        manager.onLocationUpdate(mockLocation(5f, timeMs = stillUntil + 6_000))
        assertEquals(false, lastStationaryCallback)
    }

    @Test
    fun `onMotionDetected deactivates stationary profile immediately`() = testScope.runTest {
        val profile = stationaryProfile(deactivationDelay = 0)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.defaultInterval = 5000L
        manager.defaultDistance = 0f
        manager.defaultSyncInterval = 0

        // Become stationary
        feedStillRun(manager)
        assertEquals("Stationary", switchedProfileName)
        assertTrue(manager.isStationary)

        // Motion sensor fires
        manager.onMotionDetected()
        advanceTimeBy(100) // let 0s deactivation delay coroutine run

        assertFalse(manager.isStationary)
        assertEquals(false, lastStationaryCallback)
        assertNull(switchedProfileName)
        assertEquals(5000L, switchedInterval)
    }

    @Test
    fun `onMotionDetected ignores when not stationary`() = testScope.runTest {
        every { profileHelper.getEnabledProfiles() } returns emptyList()

        val manager = createManager()
        manager.onMotionDetected()

        assertNull(lastStationaryCallback)
    }

    // --- Stationary evidence: a verdict needs fixes behind it ---

    @Test
    fun `no stationary verdict without fixes`() = testScope.runTest {
        val profile = stationaryProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // Bad reception is what silences the stream, so silence must not read as stillness.
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0))
        advanceTimeBy(600_000L)

        assertFalse(manager.isStationary)
        assertEquals(0, switchCount)
    }

    @Test
    fun `a gap in the fixes restarts the stationary run`() = testScope.runTest {
        val profile = stationaryProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // 54s of stillness at a 6s cadence, one fix short of the window
        feedStillRun(manager, spanMs = 54_000)
        assertFalse(manager.isStationary)

        // The accuracy filter starves the detector for 9m54s: unobserved time is not stillness.
        val returnedAt = t0 + 54_000 + 594_000
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = returnedAt))
        assertFalse(manager.isStationary)

        manager.onLocationUpdate(mockLocation(0.1f, timeMs = returnedAt + 54_000))
        assertFalse(manager.isStationary)

        manager.onLocationUpdate(mockLocation(0.1f, timeMs = returnedAt + 60_000))
        assertTrue(manager.isStationary)
    }

    @Test
    fun `a sparse but unbroken stream still qualifies`() = testScope.runTest {
        val profile = stationaryProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // Nine minutes apart is a dozing phone's cadence, not a gap, so it has to stay reachable.
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0))
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0 + 540_000))
        assertFalse("the first spacing is what calibrates the run", manager.isStationary)

        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0 + 1_080_000))
        assertTrue(manager.isStationary)
    }

    @Test
    fun `evidence sparser than the cap never qualifies`() = testScope.runTest {
        val profile = stationaryProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // The run's own spacing would tolerate 45 minutes. The cap does not.
        var t = t0
        repeat(4) {
            manager.onLocationUpdate(mockLocation(0.1f, timeMs = t))
            t += 2_700_000L
        }

        assertFalse(manager.isStationary)
        assertEquals(0, switchCount)
    }

    @Test
    fun `stillness is earned again after the motion sensor ends it`() = testScope.runTest {
        val profile = stationaryProfile(deactivationDelay = 0)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.defaultInterval = 5000L

        feedStillRun(manager)
        assertTrue(manager.isStationary)

        manager.onMotionDetected()
        assertFalse(manager.isStationary)

        // The spent run must not hand the verdict straight back on the next still fix
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0 + 66_000))
        assertFalse(manager.isStationary)

        feedStillRun(manager, startAtMs = t0 + 72_000)
        assertTrue(manager.isStationary)
    }

    @Test
    fun `motion before the verdict does not restart the run`() = testScope.runTest {
        every { profileHelper.getEnabledProfiles() } returns listOf(stationaryProfile())

        val manager = createManager()
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0))
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0 + 30_000))
        manager.onMotionDetected()
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0 + 60_000))

        assertTrue(manager.isStationary)
    }

    @Test
    fun `a blackout after movement does not conclude stillness`() = testScope.runTest {
        val profile = stationaryProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.defaultInterval = 5000L

        // A legitimate sparse run leaves its wide spacing behind as the calibration
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0))
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0 + 600_000))
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0 + 1_200_000))
        assertTrue(manager.isStationary)

        // Movement ends it, then reception dies and the only fixes carry no speed. Inheriting the
        // still phone's spacing must not let two far-apart fixes rebuild a verdict while driving.
        manager.onLocationUpdate(mockLocation(5f, timeMs = t0 + 1_800_000))
        assertFalse(manager.isStationary)

        manager.onLocationUpdate(mockLocation(0f, hasSpeed = false, timeMs = t0 + 2_700_000))
        manager.onLocationUpdate(mockLocation(0f, hasSpeed = false, timeMs = t0 + 4_500_000))

        assertFalse(manager.isStationary)
    }

    @Test
    fun `a long activation delay does not widen what counts as stillness`() = testScope.runTest {
        val profile = stationaryProfile(activationDelay = 600)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()

        // Activation Delay has no upper bound in the editor. A ten-minute window must not make a
        // nine-minute blackout count as nine minutes of stillness.
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0))
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0 + 540_000))
        manager.onLocationUpdate(mockLocation(0.1f, timeMs = t0 + 600_000))

        assertFalse(manager.isStationary)
        assertEquals(0, switchCount)
    }

    // --- Stationary + other conditions: priority interactions ---

    @Test
    fun `charging profile overrides stationary when charging starts`() = testScope.runTest {
        val stationary = stationaryProfile(id = 5, priority = 5)
        val charging = chargingProfile(id = 1, priority = 10)
        every { profileHelper.getEnabledProfiles() } returns listOf(charging, stationary)

        val manager = createManager()

        // Become stationary first
        feedStillRun(manager)
        assertEquals("Stationary", switchedProfileName)

        // Start charging - higher priority should take over
        manager.onChargingStateChanged(true)
        assertEquals("Charging", switchedProfileName)
    }

    @Test
    fun `falls back to stationary profile when charging stops`() = testScope.runTest {
        val stationary = stationaryProfile(id = 5, priority = 5, deactivationDelay = 0)
        val charging = chargingProfile(id = 1, priority = 10, deactivationDelay = 0)
        every { profileHelper.getEnabledProfiles() } returns listOf(charging, stationary)

        val manager = createManager()
        manager.defaultInterval = 5000L
        manager.defaultDistance = 0f
        manager.defaultSyncInterval = 0

        // Become stationary
        feedStillRun(manager)
        assertTrue(manager.isStationary)

        // Start charging - charging wins
        manager.onChargingStateChanged(true)
        assertEquals("Charging", switchedProfileName)

        // Stop charging - stationary still true, should fall back to stationary profile
        manager.onChargingStateChanged(false)
        advanceTimeBy(100) // let 0s deactivation fire
        assertEquals("Stationary", switchedProfileName)
    }

    @Test
    fun `stationary does not evaluate when no stationary profile configured`() = testScope.runTest {
        val charging = chargingProfile()
        every { profileHelper.getEnabledProfiles() } returns listOf(charging)

        val manager = createManager()

        // Feed slow locations - the stationary state is never evaluated at all
        feedStillRun(manager)
        advanceTimeBy(60_000L + 100)

        assertFalse(manager.isStationary)
    }

    @Test
    fun `speed above profile activates over stationary when moving fast`() = testScope.runTest {
        val stationary = stationaryProfile(id = 5, priority = 5)
        val fast = speedAboveProfile(id = 3, threshold = 10f, priority = 15)
        every { profileHelper.getEnabledProfiles() } returns listOf(fast, stationary)

        val manager = createManager()

        // Feed fast speeds
        repeat(ProfileConstants.SPEED_BUFFER_SIZE) {
            manager.onLocationUpdate(mockLocation(15f))
        }

        assertEquals("Fast", switchedProfileName)
        assertFalse(manager.isStationary)
    }

    // --- Clear speed buffer ---

    @Test
    fun `clearSpeedBuffer causes speed profile to deactivate`() = testScope.runTest {
        val profile = speedAboveProfile(threshold = 10f, priority = 10)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.defaultInterval = 5000L
        manager.defaultDistance = 0f
        manager.defaultSyncInterval = 0

        // Fill buffer with fast speeds - profile activates
        repeat(ProfileConstants.SPEED_BUFFER_SIZE) {
            manager.onLocationUpdate(mockLocation(15f))
        }
        assertEquals("Fast", switchedProfileName)

        // Clear buffer (e.g. entering geofence pause zone)
        manager.clearSpeedBuffer()

        // Wait past deactivation delay
        advanceTimeBy(31_000)

        // Should have reverted to defaults
        assertNull(switchedProfileName)
        assertEquals(5000L, switchedInterval)
    }

    @Test
    fun `clearSpeedBuffer allows speed below profile to stop matching`() = testScope.runTest {
        val profile = speedBelowProfile(threshold = 10f, priority = 5)
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.defaultInterval = 5000L
        manager.defaultDistance = 0f
        manager.defaultSyncInterval = 0

        // Fill buffer with slow speeds - profile activates
        repeat(ProfileConstants.SPEED_BUFFER_SIZE) {
            manager.onLocationUpdate(mockLocation(5f))
        }
        assertEquals("Slow", switchedProfileName)

        // Clear buffer
        manager.clearSpeedBuffer()

        // Wait past deactivation delay
        advanceTimeBy(61_000)

        // Should have reverted to defaults (avgSpeed is null, condition doesn't match)
        assertNull(switchedProfileName)
        assertEquals(5000L, switchedInterval)
    }

    // --- Unknown condition type ---

    @Test
    fun `unknown condition type does not match`() = runTest {
        val profile = ProfileHelper.CachedProfile(
            id = 99,
            name = "Unknown",
            intervalMs = 5000,
            minUpdateDistance = 0f,
            syncIntervalSeconds = 0,
            priority = 10,
            conditionType = "unknown_condition",
            speedThreshold = null,
            deactivationDelaySeconds = 30,
            activationDelaySeconds = 0
        )
        every { profileHelper.getEnabledProfiles() } returns listOf(profile)

        val manager = createManager()
        manager.onChargingStateChanged(true)

        assertEquals(0, switchCount)
    }
}
