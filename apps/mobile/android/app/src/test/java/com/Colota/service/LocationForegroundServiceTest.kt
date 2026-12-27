package com.Colota.service

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.hardware.SensorManager
import android.hardware.TriggerEventListener
import android.location.Location
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import com.Colota.bridge.LocationServiceModule
import com.Colota.data.DatabaseHelper
import com.Colota.data.GeofenceHelper
import com.Colota.data.SettingsKeys
import com.Colota.location.LocationAccuracy
import com.Colota.location.LocationProvider
import com.Colota.location.LocationUpdateCallback
import com.Colota.sync.PayloadBuilder
import com.Colota.colotaserver.sync.ColotaUploads
import com.Colota.colotaserver.live.LiveSharing
import com.Colota.colotaserver.status.StatusWorker
import com.Colota.sync.http.NetworkManager
import com.Colota.network.NetworkMonitor
import com.Colota.sync.SyncManager
import com.Colota.util.AppLogger
import com.Colota.util.DeviceInfoHelper
import com.Colota.util.SecureStorageHelper
import com.Colota.util.geo.haversineDistance
import io.mockk.*
import kotlinx.coroutines.*
import kotlinx.coroutines.test.*
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

/**
 * Tests for LocationForegroundService logic using mock-injected dependencies.
 *
 * Covers:
 * - handleLocationUpdate full pipeline (accuracy filter, zone check, DB save, sync, notification)
 * - Lightweight action handlers (zone recheck, profile recheck)
 * - enterPauseZone / exitPauseZone state transitions
 * - applyProfileConfig dynamic switching
 * - onDestroy cleanup
 */
@OptIn(ExperimentalCoroutinesApi::class)
class LocationForegroundServiceTest {

    private lateinit var locationProvider: LocationProvider
    private lateinit var dbHelper: DatabaseHelper
    private lateinit var geofenceHelper: GeofenceHelper
    private lateinit var syncManager: SyncManager
    private lateinit var deviceInfoHelper: DeviceInfoHelper
    private lateinit var notificationHelper: NotificationHelper
    private lateinit var profileManager: ProfileManager
    private lateinit var conditionMonitor: ConditionMonitor
    private lateinit var batteryMonitor: BatteryMonitor
    private lateinit var secureStorage: SecureStorageHelper
    private lateinit var networkManager: NetworkManager
    private lateinit var networkMonitor: NetworkMonitor
    private lateinit var androidNotificationManager: NotificationManager
    private val colotaUploads = mockk<ColotaUploads>(relaxed = true)

    private lateinit var testDispatcher: TestDispatcher
    private lateinit var testScope: TestScope
    private lateinit var defaultServiceScope: CoroutineScope
    private lateinit var service: LocationForegroundService

    @Before
    fun setUp() {
        locationProvider = mockk(relaxed = true)
        dbHelper = mockk(relaxed = true)
        geofenceHelper = mockk(relaxed = true)
        syncManager = mockk(relaxed = true)
        deviceInfoHelper = mockk(relaxed = true)
        notificationHelper = mockk(relaxed = true)
        profileManager = mockk(relaxed = true)
        conditionMonitor = mockk(relaxed = true)
        batteryMonitor = mockk(relaxed = true)
        secureStorage = mockk(relaxed = true)
        networkManager = mockk(relaxed = true)
        networkMonitor = mockk(relaxed = true)
        androidNotificationManager = mockk(relaxed = true)

        testDispatcher = UnconfinedTestDispatcher()
        Dispatchers.setMain(testDispatcher)
        testScope = TestScope(testDispatcher)
        defaultServiceScope = CoroutineScope(testDispatcher + SupervisorJob())

        every { deviceInfoHelper.getCachedBatteryStatus() } returns Pair(80, 2)
        every { deviceInfoHelper.isBatteryCritical(any()) } returns false
        every { deviceInfoHelper.isBatteryCritical() } returns false
        every { deviceInfoHelper.isLocationEnabled() } returns true
        every { geofenceHelper.getPauseZone(any()) } returns null
        // A row with another circle, as the relaxed mock hands out, is an edited zone.
        every { geofenceHelper.getGeofenceById(homeGeofence.id) } returns homeGeofence
        // Default the fresh-fix probe to a timeout (null) so requestFreshOrLastLocation falls
        // back to getLastLocation, preserving prior recheck-test behavior. Fresh-path tests override.
        every { locationProvider.getCurrentLocation(any(), any()) } answers {
            secondArg<(Location?) -> Unit>()(null)
        }
        mockkObject(PayloadBuilder)
        every { PayloadBuilder.buildLocationPayload(any(), any(), any(), any(), any(), any(), any(), any()) } returns JSONObject()
        every { PayloadBuilder.parseFieldMap(any()) } returns null
        every { PayloadBuilder.parseCustomFields(any()) } returns null
        every { syncManager.getCachedQueuedCount() } returns 0
        every { syncManager.lastSuccessfulSyncTime } returns 0L
        every { profileManager.getActiveProfileName() } returns null
        every { profileManager.defaultInterval } returns 5000L
        every { secureStorage.getAuthHeaders() } returns emptyMap()

        mockkObject(AppLogger)
        every { AppLogger.d(any(), any()) } just Runs
        every { AppLogger.i(any(), any()) } just Runs
        every { AppLogger.w(any(), any()) } just Runs
        every { AppLogger.e(any(), any(), any()) } just Runs

        mockkObject(LocationServiceModule)
        every { LocationServiceModule.sendLocationEvent(any(), any(), any()) } returns true
        every { LocationServiceModule.sendPauseZoneEvent(any(), any()) } returns true
        every { LocationServiceModule.sendPauseZoneEvent(any(), any(), any()) } returns true
        every { LocationServiceModule.sendTrackingStoppedEvent(any()) } returns true
        every { LocationServiceModule.sendProfileSwitchEvent(any(), any()) } returns true

        mockkObject(BatteryRecoveryScheduler)
        mockkObject(GeofenceHeartbeatScheduler)
        mockkObject(TrackingWatchdogScheduler)
        every { TrackingWatchdogScheduler.schedule(any()) } just Runs
        every { TrackingWatchdogScheduler.scheduleLocationOffRetry(any()) } just Runs
        every { TrackingWatchdogScheduler.cancel(any()) } just Runs
        every { GeofenceHeartbeatScheduler.schedule(any(), any()) } just Runs
        every { GeofenceHeartbeatScheduler.cancel(any()) } just Runs
        every { BatteryRecoveryScheduler.schedule(any()) } just Runs
        every { BatteryRecoveryScheduler.cancel(any()) } just Runs

        mockkStatic(android.os.Looper::class)
        every { android.os.Looper.getMainLooper() } returns mockk(relaxed = true)

        service = spyk(LocationForegroundService(), recordPrivateCalls = true)
        every { service.stopForeground(any<Int>()) } returns Unit
        @Suppress("DEPRECATION")
        every { service.stopForeground(any<Boolean>()) } returns Unit
        every { service.stopSelf() } returns Unit
        every { service.stopSelf(any()) } returns Unit
        injectDependencies()
    }

    @After
    fun tearDown() {
        defaultServiceScope.cancel()
        testScope.cancel()
        Dispatchers.resetMain()
        unmockkObject(LocationServiceModule)
        unmockkObject(PayloadBuilder)
        unmockkObject(AppLogger)
        unmockkObject(BatteryRecoveryScheduler)
        unmockkObject(GeofenceHeartbeatScheduler)
        unmockkObject(TrackingWatchdogScheduler)
        unmockkStatic(android.os.Looper::class)
        // A process-wide static: a start in one test would leave it true for the next.
        LocationForegroundService::class.java.getDeclaredField("isStarted").apply { isAccessible = true }.setBoolean(null, false)
    }

    private fun injectDependencies() {
        setField("locationProvider", locationProvider)
        setField("dbHelper", dbHelper)
        setField("geofenceHelper", geofenceHelper)
        setField("geofenceTransitions", GeofenceTransitions(geofenceHelper, dbHelper))
        setField("syncManager", syncManager)
        setField("colotaUploads", colotaUploads)
        setField("liveSharing", mockk<LiveSharing>(relaxed = true) { every { runningUntil() } returns null })
        setField("deviceInfoHelper", deviceInfoHelper)
        setField("notificationHelper", notificationHelper)
        setField("profileManager", profileManager)
        setField("conditionMonitor", conditionMonitor)
        setField("batteryMonitor", batteryMonitor)
        setField("secureStorage", secureStorage)
        setField("networkManager", networkManager)
        setField("networkMonitor", networkMonitor)
        setField("notificationManager", androidNotificationManager)
        setField("serviceScope", defaultServiceScope)
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            interval = 5000L,
            filterInaccurateLocations = true,
            accuracyThreshold = 50.0f,
            syncIntervalSeconds = 0
        ))
    }

    /**
     * Runs a test body on [testScope] with `serviceScope` pointed at `runTest`'s
     * [backgroundScope], which auto-cancels at the end of the test body. Use this for any
     * test that exercises code launching long-running jobs on `serviceScope` (eg the
     * tracking heartbeat started by `setupLocationUpdates`).
     */
    private fun runServiceTest(block: suspend TestScope.() -> Unit): TestResult = testScope.runTest {
        setField("serviceScope", backgroundScope)
        block()
    }

    private fun setField(name: String, value: Any?) {
        val field = LocationForegroundService::class.java.getDeclaredField(name)
        field.isAccessible = true
        field.set(service, value)
    }

    @Suppress("UNCHECKED_CAST")
    private fun <T> getField(name: String): T {
        val field = LocationForegroundService::class.java.getDeclaredField(name)
        field.isAccessible = true
        return field.get(service) as T
    }

    private fun mockLocation(
        lat: Double = 52.52,
        lon: Double = 13.405,
        accuracy: Float = 10f,
        altitude: Double = 50.0,
        hasAltitude: Boolean = true,
        speed: Float = 5f,
        hasSpeed: Boolean = true,
        bearing: Float = 90f,
        hasBearing: Boolean = true,
        time: Long = System.currentTimeMillis(),
        elapsedNanos: Long = 0L,
        // null measures it from the coordinates
        distanceTo: Float? = 0f
    ): Location = mockk {
        every { latitude } returns lat
        every { longitude } returns lon
        every { this@mockk.accuracy } returns accuracy
        every { this@mockk.altitude } returns altitude
        every { hasAltitude() } returns hasAltitude
        every { this@mockk.speed } returns speed
        every { hasSpeed() } returns hasSpeed
        every { this@mockk.bearing } returns bearing
        every { hasBearing() } returns hasBearing
        every { this@mockk.time } returns time
        every { elapsedRealtimeNanos } returns elapsedNanos
        every { provider } returns "gps"
        every { distanceTo(any()) } answers {
            distanceTo ?: firstArg<Location>().let { haversineDistance(lat, lon, it.latitude, it.longitude).toFloat() }
        }
        every { setSpeed(any()) } just Runs
    }

    // =========================================================================
    // handleLocationUpdate - full pipeline
    // =========================================================================

    @Test
    fun `handleLocationUpdate saves location to DB and queues sync`() = testScope.runTest {
        val location = mockLocation()
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 42L

        invokeHandleLocationUpdate(location)

        verify { dbHelper.saveLocation(
            latitude = 52.52,
            longitude = 13.405,
            accuracy = 10.0,
            altitude = 50,
            speed = 5.0,
            bearing = 90.0,
            battery = 80,
            battery_status = 2,
            timestamp = any()
        ) }
        coVerify { syncManager.queueAndSend(42L, any()) }
    }

    @Test
    fun `handleLocationUpdate sends location event to JS bridge`() = testScope.runTest {
        val location = mockLocation()
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify { LocationServiceModule.sendLocationEvent(location, 80, 2) }
    }

    @Test
    fun `handleLocationUpdate builds location payload from PayloadBuilder`() = testScope.runTest {
        val location = mockLocation()
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify { PayloadBuilder.buildLocationPayload(location, any(), 80, 2, any(), any(), any()) }
    }

    @Test
    fun `handleLocationUpdate names the geofences the fix is in when the current geofences are sent`() = testScope.runTest {
        setField("config", ServiceConfig(endpoint = "https://example.com", sendInRegions = true))
        every { geofenceHelper.getEnabledRegions() } returns listOf(GeofenceHelper.Region(1, "Home", 52.52, 13.405, 100.0))
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(mockLocation())

        verify { PayloadBuilder.buildLocationPayload(any(), any(), any(), any(), any(), any(), any(), listOf("Home")) }
    }

    /** The report knew the device was outside Home, so the next fix inside it is an enter. */
    private fun outsideHomeBefore(config: ServiceConfig) {
        setField("config", config)
        every { geofenceHelper.getEnabledRegions() } returns listOf(GeofenceHelper.Region(1, "Home", 52.52, 13.405, 100.0, createdAt = 1_700_000_000L))
        every { dbHelper.getSetting(SettingsKeys.GEOFENCE_STATE) } returns "{\"1\":false}"
        getField<GeofenceTransitions>("geofenceTransitions").restore()
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
    }

    @Test
    fun `an enter goes out after the point it happened at, when enter and leave events are sent`() = testScope.runTest {
        outsideHomeBefore(ServiceConfig(endpoint = "https://example.com", sendTransitions = true))

        invokeHandleLocationUpdate(mockLocation())

        coVerifyOrder {
            syncManager.queueAndSend(1L, any())
            syncManager.queueTransitions(match { it.single().getString("event") == "enter" && it.single().getString("desc") == "Home" })
        }
    }

    @Test
    fun `enter and leave events alone put no inregions on the points`() = testScope.runTest {
        outsideHomeBefore(ServiceConfig(endpoint = "https://example.com", sendTransitions = true))

        invokeHandleLocationUpdate(mockLocation())

        verify { PayloadBuilder.buildLocationPayload(any(), any(), any(), any(), any(), any(), any(), emptyList()) }
    }

    @Test
    fun `current geofences alone send no enter and leave events`() = testScope.runTest {
        outsideHomeBefore(ServiceConfig(endpoint = "https://example.com", sendInRegions = true))

        invokeHandleLocationUpdate(mockLocation())

        coVerify(exactly = 0) { syncManager.queueTransitions(any()) }
    }

    @Test
    fun `an enter at a fix dropped inside the active pause zone still goes out`() = testScope.runTest {
        outsideHomeBefore(ServiceConfig(endpoint = "https://example.com", sendTransitions = true))
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        every { geofenceHelper.getPauseZone(any()) } returns homeGeofence

        invokeHandleLocationUpdate(mockLocation())

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        coVerify { syncManager.queueTransitions(match { it.single().getString("event") == "enter" }) }
    }

    @Test
    fun `a leave is dated by the first fix outside, which the second one confirms`() = testScope.runTest {
        setField("config", ServiceConfig(endpoint = "https://example.com", sendTransitions = true))
        every { geofenceHelper.getEnabledRegions() } returns listOf(GeofenceHelper.Region(1, "Home", 52.52, 13.405, 100.0))
        every { dbHelper.getSetting(SettingsKeys.GEOFENCE_STATE) } returns "{\"1\":true}"
        getField<GeofenceTransitions>("geofenceTransitions").restore()
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        val now = System.currentTimeMillis()
        val firstOutside = mockLocation(lat = 52.6, time = now - 30_000)

        invokeHandleLocationUpdate(firstOutside)
        invokeHandleLocationUpdate(mockLocation(lat = 52.61, time = now))

        coVerify(exactly = 1) { syncManager.queueTransitions(match { it.single().getString("event") == "leave" }) }
        // Once for its own point, once for the leave it dates
        verify(exactly = 2) { PayloadBuilder.buildLocationPayload(firstOutside, (now - 30_000) / 1000, any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `handleLocationUpdate leaves geofences out of a GET request, which has no shape for them`() = testScope.runTest {
        setField("config", ServiceConfig(endpoint = "https://example.com", sendInRegions = true, httpMethod = "GET"))
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(mockLocation())

        verify(exactly = 0) { geofenceHelper.getEnabledRegions() }
        verify { PayloadBuilder.buildLocationPayload(any(), any(), any(), any(), any(), any(), any(), emptyList()) }
    }

    @Test
    fun `handleLocationUpdate filters inaccurate location above threshold`() = testScope.runTest {
        val location = mockLocation(accuracy = 75f)

        invokeHandleLocationUpdate(location)

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        coVerify(exactly = 0) { syncManager.queueAndSend(any(), any()) }
    }

    @Test
    fun `handleLocationUpdate passes location at exactly threshold`() = testScope.runTest {
        val location = mockLocation(accuracy = 50f)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `handleLocationUpdate skips filter when filterInaccurateLocations disabled`() = testScope.runTest {
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            filterInaccurateLocations = false,
            accuracyThreshold = 50f
        ))
        val location = mockLocation(accuracy = 500f)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `handleLocationUpdate feeds location to profile manager after accuracy filter`() = testScope.runTest {
        val location = mockLocation(accuracy = 10f)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify { profileManager.onLocationUpdate(location) }
    }

    @Test
    fun `handleLocationUpdate does not feed filtered location to profile manager`() = testScope.runTest {
        val location = mockLocation(accuracy = 75f)

        invokeHandleLocationUpdate(location)

        verify(exactly = 0) { profileManager.onLocationUpdate(any()) }
    }

    @Test
    fun `an active profile's looser accuracy threshold records fixes the global filter drops, hidden from the profile rules`() = testScope.runTest {
        setField("profileAccuracyThreshold", 200f)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(mockLocation(accuracy = 75f))

        verify { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        verify(exactly = 0) { profileManager.onLocationUpdate(any()) }
    }

    @Test
    fun `a fix the global filter drops hands its chip speed to the looser speed profiles and is not recorded`() = testScope.runTest {
        invokeHandleLocationUpdate(mockLocation(accuracy = 75f, speed = 33f))

        verify { profileManager.onLooserFix(75f, 33f) }
        verify(exactly = 0) { profileManager.onLocationUpdate(any()) }
        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `an active looser speed profile keeps judging on the fixes it records`() = testScope.runTest {
        setField("profileAccuracyThreshold", 1500f)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(mockLocation(accuracy = 75f, speed = 33f))

        verify { profileManager.onLooserFix(75f, 33f) }
        verify { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `a fix without a chip speed tells the looser speed profiles nothing, whatever the fallback derives`() = testScope.runTest {
        setField("profileAccuracyThreshold", 1500f)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        val now = System.currentTimeMillis()
        setField("lastKnownLocation", mockLocation(time = now - 5_000, distanceTo = 50f))
        val location = mockLocation(accuracy = 75f, hasSpeed = false, time = now)
        every { location.setSpeed(any()) } answers { every { location.hasSpeed() } returns true }

        invokeHandleLocationUpdate(location)

        verify { location.setSpeed(any()) }
        verify(exactly = 0) { profileManager.onLooserFix(any(), any()) }
    }

    @Test
    fun `a coarse position far from the last fix still hands over its chip speed, since the jump filter judges positions`() = testScope.runTest {
        val now = System.currentTimeMillis()
        setField("lastKnownLocation", mockLocation(time = now - 10_000, distanceTo = 1_500f))

        invokeHandleLocationUpdate(mockLocation(accuracy = 75f, speed = 33f, time = now))

        verify { profileManager.onLooserFix(75f, 33f) }
    }

    @Test
    fun `a coarse fix in a pause zone switches no profile, so it cannot open the way for one that ends the pause`() = testScope.runTest {
        setField("insidePauseZone", true)

        invokeHandleLocationUpdate(mockLocation(accuracy = 75f, speed = 5f))

        verify(exactly = 0) { profileManager.onLooserFix(any(), any()) }
    }

    @Test
    fun `an active profile's stricter accuracy threshold keeps fixes out of the record but still shows them to the profile rules`() = testScope.runTest {
        setField("profileAccuracyThreshold", 20f)
        val location = mockLocation(accuracy = 30f)

        invokeHandleLocationUpdate(location)

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        verify { profileManager.onLocationUpdate(location) }
    }

    @Test
    fun `an active profile's accuracy threshold limits the record even with the global filter off`() = testScope.runTest {
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            filterInaccurateLocations = false,
            accuracyThreshold = 50f
        ))
        setField("profileAccuracyThreshold", 100f)
        val location = mockLocation(accuracy = 150f)

        invokeHandleLocationUpdate(location)

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        verify { profileManager.onLocationUpdate(location) }
    }

    @Test
    fun `handleLocationUpdate updates lastKnownLocation`() = testScope.runTest {
        val location = mockLocation()
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        assertEquals(location, getField<Location?>("lastKnownLocation"))
    }

    @Test
    fun `handleLocationUpdate handles null altitude`() = testScope.runTest {
        val location = mockLocation(hasAltitude = false)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify { dbHelper.saveLocation(
            any(), any(), any(),
            altitude = null,
            any(), any(), any(), any(), any()
        ) }
    }

    @Test
    fun `handleLocationUpdate handles null speed when no previous location`() = testScope.runTest {
        val location = mockLocation(hasSpeed = false)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify { dbHelper.saveLocation(
            any(), any(), any(), any(),
            speed = null,
            any(), any(), any(), any()
        ) }
        verify(exactly = 0) { location.setSpeed(any()) }
    }

    private fun mockSpeedReport(reported: Float, time: Long): Location {
        var current: Float? = reported
        return mockLocation(time = time).also {
            every { it.hasSpeed() } answers { current != null }
            every { it.speed } answers { current ?: 0f }
            every { it.removeSpeed() } answers { current = null }
            every { it.setSpeed(any()) } answers { current = firstArg() }
        }
    }

    @Test
    fun `an infinite or NaN speed is replaced by the speed between the two fixes`() = testScope.runTest {
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        val now = System.currentTimeMillis()

        for (reported in listOf(Float.POSITIVE_INFINITY, Float.NEGATIVE_INFINITY, Float.NaN)) {
            clearMocks(dbHelper, answers = false)
            setField("lastKnownLocation", mockLocation(time = now - 10_000, distanceTo = 300f))

            invokeHandleLocationUpdate(mockSpeedReport(reported, now))

            verify(exactly = 1) { dbHelper.saveLocation(
                any(), any(), any(), any(),
                speed = 30.0,
                any(), any(), any(), any()
            ) }
        }
    }

    @Test
    fun `an infinite speed on the first fix is saved as no speed`() = testScope.runTest {
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(mockSpeedReport(Float.POSITIVE_INFINITY, System.currentTimeMillis()))

        verify(exactly = 1) { dbHelper.saveLocation(
            any(), any(), any(), any(),
            speed = null,
            any(), any(), any(), any()
        ) }
    }

    // =========================================================================
    // Position-jump filter (#382) - implied-speed vs chip-Doppler-speed disagreement
    // =========================================================================

    @Test
    fun `position-jump filter drops fix when implied speed far exceeds chip speed`() = testScope.runTest {
        // Bug signature: chip reports 0 m/s but position jumps 1670m in 10s (implied 167 m/s).
        val now = System.currentTimeMillis()
        val prev = mockLocation(time = now - 10_000, distanceTo = 1670f)
        setField("lastKnownLocation", prev)

        val jump = mockLocation(hasSpeed = true, speed = 0f, time = now)
        invokeHandleLocationUpdate(jump)

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        // Anchor must stay on prev so the next good fix is judged against a trusted point.
        assertEquals(prev, getField<Location?>("lastKnownLocation"))
    }

    /** After a Wi-Fi drop the probe can land kilometres off; the good fixes after it are not jumps. */
    @Test
    fun `position-jump filter keeps a good fix after a coarse reference`() = testScope.runTest {
        val now = System.currentTimeMillis()
        val coarse = mockLocation(accuracy = 18_673f, time = now - 10_000, distanceTo = 1_100f)
        setField("lastKnownLocation", coarse)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        val good = mockLocation(accuracy = 8f, hasSpeed = true, speed = 0f, time = now)
        invokeHandleLocationUpdate(good)

        verify(exactly = 1) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        assertEquals(good, getField<Location?>("lastKnownLocation"))
    }

    @Test
    fun `position-jump filter keeps flight cruise where chip and implied agree`() = testScope.runTest {
        // ~250 m/s (900 km/h) cruise. Both measurements agree -> ratio check passes.
        val now = System.currentTimeMillis()
        val prev = mockLocation(time = now - 5_000, distanceTo = 1250f)  // 1250m in 5s = 250 m/s
        setField("lastKnownLocation", prev)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        val cruise = mockLocation(hasSpeed = true, speed = 250f, time = now)
        invokeHandleLocationUpdate(cruise)

        verify { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `position-jump filter keeps highway driving`() = testScope.runTest {
        val now = System.currentTimeMillis()
        val prev = mockLocation(time = now - 2_000, distanceTo = 60f)  // 60m in 2s = 30 m/s
        setField("lastKnownLocation", prev)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        val driving = mockLocation(hasSpeed = true, speed = 30f, time = now)
        invokeHandleLocationUpdate(driving)

        verify { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `position-jump filter keeps stationary GPS jitter below floor`() = testScope.runTest {
        // chip=0, implied=0.5 m/s. Implied is below the 20 m/s floor -> not flagged.
        val now = System.currentTimeMillis()
        val prev = mockLocation(time = now - 10_000, distanceTo = 5f)
        setField("lastKnownLocation", prev)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        val jitter = mockLocation(hasSpeed = true, speed = 0f, time = now)
        invokeHandleLocationUpdate(jitter)

        verify { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `position-jump filter bypassed when gap exceeds window`() = testScope.runTest {
        // 10-minute gap (e.g. post-airplane-mode, deep sleep resume). Implied is huge but
        // we cannot judge it, so the first fix after a long pause is accepted unconditionally.
        val now = System.currentTimeMillis()
        val prev = mockLocation(time = now - 600_000, distanceTo = 50_000f)
        setField("lastKnownLocation", prev)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        val resume = mockLocation(hasSpeed = true, speed = 0f, time = now)
        invokeHandleLocationUpdate(resume)

        verify { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `position-jump filter skipped when chip omits speed`() = testScope.runTest {
        // Without chip-Doppler speed there's nothing to compare against, so we can't tell
        // a jump from a legitimate fast fix - accept rather than false-drop flight fixes.
        val now = System.currentTimeMillis()
        val prev = mockLocation(time = now - 10_000, distanceTo = 1670f)
        setField("lastKnownLocation", prev)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        val noSpeed = mockLocation(hasSpeed = false, time = now)
        invokeHandleLocationUpdate(noSpeed)

        verify { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `position-jump filter not applied on first fix without previous anchor`() = testScope.runTest {
        // No lastKnownLocation -> nothing to compare against; first fix is always accepted.
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        val firstFix = mockLocation(hasSpeed = true, speed = 0f)
        invokeHandleLocationUpdate(firstFix)

        verify { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `consecutive position-jumps both dropped with anchor stuck on last good fix`() = testScope.runTest {
        val t0 = System.currentTimeMillis()
        val anchor = mockLocation(time = t0, distanceTo = 1670f)
        setField("lastKnownLocation", anchor)

        val jump1 = mockLocation(hasSpeed = true, speed = 0f, time = t0 + 10_000)
        invokeHandleLocationUpdate(jump1)
        val jump2 = mockLocation(hasSpeed = true, speed = 0f, time = t0 + 20_000)
        invokeHandleLocationUpdate(jump2)

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        assertEquals(anchor, getField<Location?>("lastKnownLocation"))
    }

    // =========================================================================
    // Impossible-travel filter - no gap excuses outrunning an airliner
    // =========================================================================

    private fun verifySaved(times: Int) {
        verify(exactly = times) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `impossible-travel filter drops a spoofed fix after a gap the jump filter skips`() = testScope.runTest {
        val now = System.currentTimeMillis()
        val home = mockLocation(lat = 49.00, lon = 32.00, accuracy = 14f, time = now - 311_000, distanceTo = 12_000_000f)
        setField("lastKnownLocation", home)

        val lima = mockLocation(lat = -12.045, lon = -77.042, accuracy = 28f, hasSpeed = true, speed = 56f, time = now)
        invokeHandleLocationUpdate(lima)

        verifySaved(0)
        assertEquals(home, getField<Location?>("lastKnownLocation"))
    }

    @Test
    fun `impossible-travel filter drops a far fix without chip speed`() = testScope.runTest {
        val now = System.currentTimeMillis()
        val prev = mockLocation(time = now - 10_000, distanceTo = 50_000f)  // 50 km in 10s
        setField("lastKnownLocation", prev)

        invokeHandleLocationUpdate(mockLocation(hasSpeed = false, time = now))

        verifySaved(0)
    }

    @Test
    fun `impossible-travel filter drops a whole spoofed run and accepts the return home`() = testScope.runTest {
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        val t0 = System.currentTimeMillis()
        val home = mockLocation(lat = 49.00, lon = 32.00, accuracy = 14f, time = t0)
        setField("lastKnownLocation", home)

        // Six fixes circling Lima every 30s at a steady 56 m/s - consistent with each other, not with home.
        val run = (0 until 6).map { i ->
            mockLocation(lat = -12.04, lon = -77.05, accuracy = 20f, hasSpeed = true, speed = 56f, time = t0 + 311_000 + i * 30_000L)
        }
        run.forEach { every { home.distanceTo(it) } returns 12_000_000f }
        run.forEach { invokeHandleLocationUpdate(it) }

        verifySaved(0)
        assertEquals(home, getField<Location?>("lastKnownLocation"))

        val back = mockLocation(lat = 49.00, lon = 32.00, accuracy = 11f, hasSpeed = true, speed = 0f, time = t0 + 1_000_000)
        every { home.distanceTo(back) } returns 5f
        invokeHandleLocationUpdate(back)

        verifySaved(1)
        assertEquals(back, getField<Location?>("lastKnownLocation"))
    }

    @Test
    fun `impossible-travel filter judges the gap by the monotonic clock, not a spoofed fix time`() = testScope.runTest {
        // The spoofer also shifts GNSS time 20 years ahead; by fix time the jump would look affordable.
        val now = System.currentTimeMillis()
        val home = mockLocation(time = now, elapsedNanos = 1_000_000_000_000L, distanceTo = 12_000_000f)
        setField("lastKnownLocation", home)

        val spoofed = mockLocation(
            hasSpeed = false,
            time = now + 20L * 365 * 24 * 3_600_000,
            elapsedNanos = 1_000_000_000_000L + 30_000_000_000L
        )
        invokeHandleLocationUpdate(spoofed)

        verifySaved(0)
    }

    @Test
    fun `impossible-travel filter keeps a long-haul flight after a long gap`() = testScope.runTest {
        // 12,000 km in 10 h (333 m/s average, incl. tailwind) - the first fix on landing must be kept.
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        val now = System.currentTimeMillis()
        val departure = mockLocation(time = now - 36_000_000, distanceTo = 12_000_000f)
        setField("lastKnownLocation", departure)

        invokeHandleLocationUpdate(mockLocation(hasSpeed = true, speed = 0f, time = now))

        verifySaved(1)
    }

    @Test
    fun `impossible-travel filter allows for both fixes' accuracy`() = testScope.runTest {
        // 2 km in 1s is impossible between precise fixes, but the anchor only claims +-3 km
        // (e.g. a cell-based probe fix), so a precise fix after it is kept.
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        val now = System.currentTimeMillis()
        val prev = mockLocation(accuracy = 3_000f, time = now - 1_000, distanceTo = 2_000f)
        setField("lastKnownLocation", prev)

        invokeHandleLocationUpdate(mockLocation(accuracy = 10f, hasSpeed = false, time = now))

        verifySaved(1)
    }

    // Fix times stay equal in the run tests, so only the monotonic stamp real fixes carry can measure a run.
    private val sameFixTime = 1_793_000_000_000L

    private fun streamedFix(atMinute: Int, accuracy: Float = 10f) = mockLocation(
        lat = 52.52 + atMinute / 1_000.0, hasSpeed = false, accuracy = accuracy,
        time = sameFixTime, elapsedNanos = (1_000L + atMinute * 60L) * 1_000_000_000L
    )

    private fun farAnchorAtMinuteZero() = mockLocation(
        lat = -12.04, lon = -77.05, time = sameFixTime, elapsedNanos = 1_000L * 1_000_000_000L, distanceTo = 12_000_000f
    )

    @Test
    fun `impossible-travel filter re-anchors after a long run so a bad anchor can't block tracking`() = testScope.runTest {
        // The anchor itself is the bad fix, so every real fix after it looks impossible. Rejections over
        // 15 min mean the newest fix replaces the anchor rather than dropping hours of real track.
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        setField("lastKnownLocation", farAnchorAtMinuteZero())

        listOf(1, 2, 3, 15).forEach { invokeHandleLocationUpdate(streamedFix(it)) }
        verifySaved(0)

        val reanchor = streamedFix(16)
        invokeHandleLocationUpdate(reanchor)
        verifySaved(1)
        assertEquals(reanchor, getField<Location?>("lastKnownLocation"))
    }

    @Test
    fun `impossible-travel filter needs several rejections, so one far fix after a long gap can't re-anchor`() = testScope.runTest {
        // A 20 min interval or a Doze gap puts the second far fix 20 min into its run after one rejection.
        val anchor = farAnchorAtMinuteZero()
        setField("lastKnownLocation", anchor)

        invokeHandleLocationUpdate(streamedFix(20))
        invokeHandleLocationUpdate(streamedFix(40))

        verifySaved(0)
        assertEquals(anchor, getField<Location?>("lastKnownLocation"))
    }

    @Test
    fun `a re-anchor fix the profile accuracy filter drops keeps the run, so the next accurate fix re-anchors`() = testScope.runTest {
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        setField("profileAccuracyThreshold", 20f)
        setField("lastKnownLocation", farAnchorAtMinuteZero())

        listOf(1, 2, 3).forEach { invokeHandleLocationUpdate(streamedFix(it)) }
        invokeHandleLocationUpdate(streamedFix(16, accuracy = 50f))
        verifySaved(0)

        val accurate = streamedFix(17)
        invokeHandleLocationUpdate(accurate)
        verifySaved(1)
        assertEquals(accurate, getField<Location?>("lastKnownLocation"))
    }

    @Test
    fun `a re-anchor starts a new run, so the next far fix is judged against the new anchor alone`() = testScope.runTest {
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        setField("lastKnownLocation", farAnchorAtMinuteZero())
        listOf(1, 2, 3).forEach { invokeHandleLocationUpdate(streamedFix(it)) }
        val reanchor = streamedFix(16)
        invokeHandleLocationUpdate(reanchor)

        val farFromNewAnchor = streamedFix(17)
        every { reanchor.distanceTo(farFromNewAnchor) } returns 12_000_000f
        invokeHandleLocationUpdate(farFromNewAnchor)

        verifySaved(1)
        assertEquals(reanchor, getField<Location?>("lastKnownLocation"))
    }

    @Test
    fun `a plausible fix too coarse to record still confirms the anchor and ends the run`() = testScope.runTest {
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        setField("profileAccuracyThreshold", 20f)
        val anchor = farAnchorAtMinuteZero()
        setField("lastKnownLocation", anchor)
        listOf(1, 2, 3).forEach { invokeHandleLocationUpdate(streamedFix(it)) }
        val nearAnchor = streamedFix(4, accuracy = 50f)
        every { anchor.distanceTo(nearAnchor) } returns 5f
        invokeHandleLocationUpdate(nearAnchor)

        invokeHandleLocationUpdate(streamedFix(16))

        verifySaved(0)
    }

    @Test
    fun `stopping the stream starts the impossible-travel run again`() = testScope.runTest {
        // A hold or a stop splits the run, so rejections before it cannot let the first fix after it re-anchor.
        setField("lastKnownLocation", farAnchorAtMinuteZero())

        listOf(1, 2, 3).forEach { invokeHandleLocationUpdate(streamedFix(it)) }
        invokeStopLocationUpdates()
        invokeHandleLocationUpdate(streamedFix(17))

        verifySaved(0)
    }

    @Test
    fun `impossible-travel run restarts after a plausible fix`() = testScope.runTest {
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        val t0 = System.currentTimeMillis()
        val home = mockLocation(time = t0)
        setField("lastKnownLocation", home)

        val spoof1 = mockLocation(hasSpeed = false, time = t0 + 60_000)
        every { home.distanceTo(spoof1) } returns 12_000_000f
        invokeHandleLocationUpdate(spoof1)
        assertNotNull(getField<Location?>("impossibleJumpRunStart"))

        val real = mockLocation(hasSpeed = false, time = t0 + 120_000)
        every { home.distanceTo(real) } returns 5f
        invokeHandleLocationUpdate(real)

        assertNull(getField<Location?>("impossibleJumpRunStart"))
        verifySaved(1)
    }

    // A spoofed probe or last-known fix must not become the anchor, or the spoofed stream after it reads as plausible.
    private fun homeAnchor() = mockLocation(lat = 52.50, lon = 13.40, time = System.currentTimeMillis() - 120_000, distanceTo = 12_000_000f)

    /** A plain zone pause, which keeps the stream running. */
    private fun pauseAt(zone: GeofenceHelper.Geofence) {
        setField("insidePauseZone", true)
        setField("currentZoneName", zone.name)
        setField("currentZoneGeofence", zone)
        setField("locationUpdateCallback", mockk<LocationUpdateCallback>(relaxed = true))
    }

    private fun pausedAtHomeWithAnchor(): Location {
        pauseAt(homeGeofence)
        return homeAnchor().also { setField("lastKnownLocation", it) }
    }

    /** The timestamps of the saved points, in the order they are saved. */
    private fun savedTimes(): List<Long> = mutableListOf<Long>().also { times ->
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), capture(times)) } returns 1L
    }

    private fun probeReturns(fix: Location) {
        every { locationProvider.getCurrentLocation(any(), any()) } answers { secondArg<(Location?) -> Unit>()(fix) }
    }

    private fun lastKnownReturns(fix: Location) {
        every { locationProvider.getLastLocation(any(), any()) } answers { firstArg<(Location?) -> Unit>()(fix) }
    }

    @Test
    fun `a far probe fix on a zone recheck neither ends the pause nor becomes the anchor`() {
        val anchor = pausedAtHomeWithAnchor()
        probeReturns(mockLocation(lat = -12.04, lon = -77.05))

        invokeHandleZoneRecheckAction()

        assertTrue(getField("insidePauseZone"))
        assertEquals(anchor, getField<Location?>("lastKnownLocation"))
    }

    @Test
    fun `a far probe fix from the pause watchdog neither ends the pause nor becomes the anchor`() {
        val anchor = pausedAtHomeWithAnchor()
        setField("lastFixAtMs", -700_000L)
        probeReturns(mockLocation(lat = -12.04, lon = -77.05))

        invokeRunPauseWatchdogTick()

        assertTrue(getField("insidePauseZone"))
        assertEquals(anchor, getField<Location?>("lastKnownLocation"))
    }

    @Test
    fun `a far probe fix on a restored pause neither ends the pause nor becomes the anchor`() {
        val anchor = pausedAtHomeWithAnchor()
        probeReturns(mockLocation(lat = -12.04, lon = -77.05))

        invokeSetupLocationUpdates()

        assertTrue(getField("insidePauseZone"))
        assertEquals(anchor, getField<Location?>("lastKnownLocation"))
    }

    @Test
    fun `a far last-known fix at a start does not become the anchor`() {
        val anchor = homeAnchor()
        setField("lastKnownLocation", anchor)
        lastKnownReturns(mockLocation(lat = -12.04, lon = -77.05))

        invokeSetupLocationUpdates()

        assertEquals(anchor, getField<Location?>("lastKnownLocation"))
    }

    @Test
    fun `a far last-known fix on a zone recheck outside a pause does not become the anchor`() {
        val anchor = homeAnchor()
        setField("lastKnownLocation", anchor)
        lastKnownReturns(mockLocation(lat = -12.04, lon = -77.05))

        invokeHandleZoneRecheckAction()

        assertEquals(anchor, getField<Location?>("lastKnownLocation"))
    }

    // =========================================================================
    // applySpeedFallback
    // =========================================================================

    @Test
    fun `applySpeedFallback calculates speed from consecutive points`() = testScope.runTest {
        val now = System.currentTimeMillis()
        val prev = mockLocation(time = now - 10_000, distanceTo = 50f)  // 50m in 10s = 5 m/s
        setField("lastKnownLocation", prev)

        val location = mockLocation(hasSpeed = false, time = now)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify { location.setSpeed(5.0f) }
    }

    @Test
    fun `applySpeedFallback does not override GPS-provided speed`() = testScope.runTest {
        val now = System.currentTimeMillis()
        val prev = mockLocation(time = now - 10_000, distanceTo = 50f)
        setField("lastKnownLocation", prev)

        val location = mockLocation(hasSpeed = true, speed = 3f, time = now)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify(exactly = 0) { location.setSpeed(any()) }
    }

    @Test
    fun `applySpeedFallback skips when time delta too small`() = testScope.runTest {
        val now = System.currentTimeMillis()
        val prev = mockLocation(time = now - 500, distanceTo = 50f)  // 500ms
        setField("lastKnownLocation", prev)

        val location = mockLocation(hasSpeed = false, time = now)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify(exactly = 0) { location.setSpeed(any()) }
    }

    @Test
    fun `applySpeedFallback skips when time delta too large`() = testScope.runTest {
        val now = System.currentTimeMillis()
        val prev = mockLocation(time = now - 120_000, distanceTo = 500f)  // 2 minutes
        setField("lastKnownLocation", prev)

        val location = mockLocation(hasSpeed = false, time = now)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify(exactly = 0) { location.setSpeed(any()) }
    }

    @Test
    fun `applySpeedFallback rejects unreasonable speed`() = testScope.runTest {
        val now = System.currentTimeMillis()
        // 500m/s > 400 cap; the coarse prev keeps it inside the impossible-travel allowance so the cap is what rejects it.
        val prev = mockLocation(accuracy = 100f, time = now - 1000, distanceTo = 500f)
        setField("lastKnownLocation", prev)

        val location = mockLocation(hasSpeed = false, time = now)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify(exactly = 0) { location.setSpeed(any()) }
    }

    @Test
    fun `applySpeedFallback calculates at exactly 1s boundary`() = testScope.runTest {
        val now = System.currentTimeMillis()
        val prev = mockLocation(time = now - 1000, distanceTo = 10f)  // 10m in 1s = 10 m/s
        setField("lastKnownLocation", prev)

        val location = mockLocation(hasSpeed = false, time = now)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify { location.setSpeed(10.0f) }
    }

    @Test
    fun `applySpeedFallback calculates at exactly 60s boundary`() = testScope.runTest {
        val now = System.currentTimeMillis()
        val prev = mockLocation(time = now - 60_000, distanceTo = 120f)  // 120m in 60s = 2 m/s
        setField("lastKnownLocation", prev)

        val location = mockLocation(hasSpeed = false, time = now)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify { location.setSpeed(2.0f) }
    }

    @Test
    fun `handleLocationUpdate starts entry delay when location enters geofence`() = testScope.runTest {
        every { geofenceHelper.getPauseZone(any()) } returns homeGeofence
        val location = mockLocation()
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        // Entry delay pending - not yet inside zone
        assertFalse(getField("insidePauseZone"))
        assertEquals(homeGeofence, getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
        // GPS location is saved during the delay window
        verify { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        // Zone event not sent until delay completes
        verify(exactly = 0) { LocationServiceModule.sendPauseZoneEvent(true, any()) }
    }

    @Test
    fun `handleLocationUpdate skips saving but sends UI event when already inside pause zone`() = testScope.runTest {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        every { geofenceHelper.getPauseZone(any()) } returns homeGeofence
        val location = mockLocation()

        invokeHandleLocationUpdate(location)

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        verify { LocationServiceModule.sendLocationEvent(location, any(), any()) }
    }

    @Test
    fun `handleLocationUpdate starts entry delay when moving between zones`() = testScope.runTest {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        every { geofenceHelper.getPauseZone(any()) } returns officeGeofence
        val location = mockLocation()
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        // Still in Home until delay fires
        assertTrue(getField("insidePauseZone"))
        assertEquals("Home", getField<String?>("currentZoneName"))
        assertEquals(officeGeofence, getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
    }

    @Test
    fun `the second fix outside ends the pause and saves the anchor, the first and itself`() = runServiceTest {
        val saved = savedTimes()
        // A slow server must not change the order
        coEvery { syncManager.queueAndSend(any(), any()) } coAnswers { delay(1_000) }
        pauseAt(homeGeofence)

        invokeHandleLocationUpdate(mockLocation(time = 1_000_000L))
        assertTrue(getField("insidePauseZone"))
        assertTrue(saved.isEmpty())
        invokeHandleLocationUpdate(mockLocation(time = 1_005_000L))

        assertFalse(getField("insidePauseZone"))
        assertNull(getField<String?>("currentZoneName"))
        verify { LocationServiceModule.sendPauseZoneEvent(false, "Home") }
        advanceTimeBy(60_001)
        assertEquals(listOf(999L, 1_000L, 1_005L), saved)
        verify(exactly = 0) { locationProvider.getCurrentLocation(any(), any()) }
    }

    @Test
    fun `the second fix is requested after a minute and only confirms, so the stay at the destination is saved`() = runServiceTest {
        val saved = savedTimes()
        setField("config", getField<ServiceConfig>("config").copy(interval = 300_000L, minUpdateDistance = 50f))
        pauseAt(homeGeofence)
        probeReturns(mockLocation(lat = 52.53, time = 1_060_000L, distanceTo = null))

        invokeHandleLocationUpdate(mockLocation(time = 1_000_000L, distanceTo = null))
        assertTrue(getField("insidePauseZone"))
        advanceTimeBy(60_001)
        assertFalse(getField("insidePauseZone"))
        // 11 m from the probe, a kilometre from the first fix outside
        invokeHandleLocationUpdate(mockLocation(lat = 52.5301, time = 1_300_000L, distanceTo = null))

        assertEquals(listOf(999L, 1_000L, 1_300L), saved)
    }

    @Test
    fun `the waiting fix delivered again is no second one and leaves the request for it in place`() = runServiceTest {
        pauseAt(homeGeofence)
        probeReturns(mockLocation(time = 1_000_000L))

        repeat(2) { invokeHandleLocationUpdate(mockLocation(time = 1_000_000L)) }
        advanceTimeBy(60_001)

        assertTrue(getField("insidePauseZone"))
        verify(exactly = 1) { locationProvider.getCurrentLocation(any(), any()) }
    }

    @Test
    fun `the zone heartbeat records nothing until the second fix was asked for, then goes on`() = runServiceTest {
        val saved = savedTimes()
        pauseAt(homeGeofence)
        invokeHandleLocationUpdate(mockLocation(time = 1_000_000L))

        invokeRecordHeartbeatLocation()
        assertTrue(saved.isEmpty())
        advanceTimeBy(60_001)
        invokeRecordHeartbeatLocation()

        assertEquals(1, saved.size)
    }

    @Test
    fun `a probe that answers after the service was destroyed changes nothing`() = testScope.runTest {
        val answer = slot<(Location?) -> Unit>()
        every { locationProvider.getCurrentLocation(any(), capture(answer)) } just Runs
        every { geofenceHelper.getPauseZone(any()) } returns homeGeofence
        pauseAt(homeGeofence)
        invokeHandleZoneRecheckAction()
        setField("serviceScope", null)

        answer.captured(mockLocation())

        verify(exactly = 0) { LocationServiceModule.sendPauseZoneEvent(any(), any(), any()) }
    }

    @Test
    fun `a hold that starts after the first fix outside does not hide the departure`() = runServiceTest {
        val zone = homeGeofence.copy(pauseOnMotionless = true)
        every { geofenceHelper.getGeofenceById(zone.id) } returns zone
        pauseAt(zone)
        probeReturns(mockLocation(time = 1_060_000L))

        invokeHandleLocationUpdate(mockLocation(time = 1_000_000L))
        invokeOnMotionStateChange(MotionState.STATIONARY)
        advanceTimeBy(60_001)

        assertFalse(getField("insidePauseZone"))
    }

    @Test
    fun `stray fixes between fixes at home neither end the pause nor are saved`() = testScope.runTest {
        pauseAt(homeGeofence)
        every { geofenceHelper.getPauseZone(match { it.latitude == homeGeofence.lat }) } returns homeGeofence
        fun atHome(time: Long) =
            mockLocation(lat = homeGeofence.lat, lon = homeGeofence.lon, speed = 0f, time = time, distanceTo = null)
        invokeHandleLocationUpdate(atHome(990_000L))

        // 2 km away without a chip speed, as a network fix is: the filters let it in, and would drop the next fix at
        // home if they judged that one by it.
        for (time in listOf(1_000_000L, 1_020_000L)) {
            invokeHandleLocationUpdate(mockLocation(hasSpeed = false, time = time, distanceTo = null))
            invokeHandleLocationUpdate(atHome(time + 10_000))
        }

        assertTrue(getField("insidePauseZone"))
        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `the first fix outside starts the departure however late the second comes`() = testScope.runTest {
        val saved = savedTimes()
        pauseAt(homeGeofence)

        invokeHandleLocationUpdate(mockLocation(time = 1_000_000L))
        invokeHandleLocationUpdate(mockLocation(time = 9_000_000L))

        assertFalse(getField("insidePauseZone"))
        assertEquals(listOf(999L, 1_000L, 9_000L), saved)
    }

    @Test
    fun `the next stay in the zone starts its own count`() = testScope.runTest {
        pauseAt(homeGeofence)
        invokeHandleLocationUpdate(mockLocation(time = 1_000_000L))
        invokeHandleLocationUpdate(mockLocation(time = 1_005_000L))
        assertFalse(getField("insidePauseZone"))

        pauseAt(homeGeofence)
        invokeHandleLocationUpdate(mockLocation(time = 2_000_000L))

        assertTrue(getField("insidePauseZone"))
    }

    @Test
    fun `a fix from before a hold does not count towards the departure after it`() = runServiceTest {
        val zone = homeGeofence.copy(pauseOnMotionless = true)
        every { geofenceHelper.getGeofenceById(zone.id) } returns zone
        pauseAt(zone)
        invokeHandleLocationUpdate(mockLocation(time = 1_000_000L))

        invokeOnMotionStateChange(MotionState.STATIONARY)
        invokeOnMotionStateChange(MotionState.MOVING)
        invokeHandleLocationUpdate(mockLocation(time = 2_000_000L))

        assertTrue(getField("insidePauseZone"))
    }

    @Test
    fun `a probe the accuracy filter would drop counts as the first fix outside but is not saved`() = testScope.runTest {
        val saved = savedTimes()
        pauseAt(homeGeofence)

        invokeRecheckZoneWithLocation(mockLocation(lat = 52.60, accuracy = 3_000f, time = 1_000_000L))
        invokeHandleLocationUpdate(mockLocation(time = 1_005_000L))

        assertFalse(getField("insidePauseZone"))
        assertEquals(listOf(999L, 1_005L), saved)
    }

    @Test
    fun `neither fix of a departure carries the name of the zone it left`() = testScope.runTest {
        setField("config", ServiceConfig(endpoint = "https://example.com", sendInRegions = true))
        every { geofenceHelper.getEnabledRegions() } returns listOf(homeRegion)
        every { dbHelper.getSetting(SettingsKeys.GEOFENCE_STATE) } returns "{\"1\":true}"
        getField<GeofenceTransitions>("geofenceTransitions").restore()
        pauseAt(homeGeofence)
        val probed = mockLocation(time = 1_000_000L)
        val streamed = mockLocation(time = 1_005_000L)

        // The report sees streamed fixes only, so for it the second one is the first
        invokeRecheckZoneWithLocation(probed)
        invokeHandleLocationUpdate(streamed)

        verify { PayloadBuilder.buildLocationPayload(probed, any(), any(), any(), any(), any(), any(), emptyList()) }
        verify { PayloadBuilder.buildLocationPayload(streamed, any(), any(), any(), any(), any(), any(), emptyList()) }
    }

    @Test
    fun `a single fix between two pause zones leaves the first and starts the delay of the second`() = testScope.runTest {
        val saved = savedTimes()
        pauseAt(homeGeofence)
        invokeHandleLocationUpdate(mockLocation(time = 1_000_000L))
        every { geofenceHelper.getPauseZone(any()) } returns officeGeofence

        invokeHandleLocationUpdate(mockLocation(time = 1_060_000L))

        assertFalse(getField("insidePauseZone"))
        assertEquals(officeGeofence, getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
        assertEquals(listOf(999L, 1_000L, 1_060L), saved)
    }

    @Test
    fun `handleLocationUpdate converts timestamp to seconds`() = testScope.runTest {
        val timeMs = 1700000000000L
        val location = mockLocation(time = timeMs)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(),
            timestamp = 1700000000L
        ) }
    }

    // =========================================================================
    // setupLocationUpdates - error handling
    // =========================================================================

    @Test
    fun `setupLocationUpdates stops service on SecurityException`() {
        every { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) } throws SecurityException("no permission")

        invokeSetupLocationUpdates()

        verify { service.stopSelf() }
    }

    @Test
    fun `setupLocationUpdates stops service on generic Exception`() {
        every { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) } throws RuntimeException("provider crashed")

        invokeSetupLocationUpdates()

        verify { service.stopSelf() }
    }

    // =========================================================================
    // Lightweight action handlers
    // =========================================================================

    @Test
    fun `ACTION_RECHECK_ZONE with fresh location starts entry delay`() {
        val freshLocation = mockLocation(time = System.currentTimeMillis())
        setField("lastKnownLocation", freshLocation)
        every { geofenceHelper.getPauseZone(freshLocation) } returns parkGeofence

        invokeHandleZoneRecheckAction()

        assertFalse(getField("insidePauseZone"))
        assertEquals(parkGeofence, getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
    }

    @Test
    fun `ACTION_RECHECK_ZONE with stale location requests from provider`() {
        val staleLocation = mockLocation(time = System.currentTimeMillis() - 120_000)
        setField("lastKnownLocation", staleLocation)

        invokeHandleZoneRecheckAction()

        verify { locationProvider.getLastLocation(any(), any()) }
    }

    @Test
    fun `ACTION_RECHECK_ZONE with no cached location requests from provider`() {
        setField("lastKnownLocation", null)

        invokeHandleZoneRecheckAction()

        verify { locationProvider.getLastLocation(any(), any()) }
    }

    @Test
    fun `ACTION_RECHECK_ZONE exits zone when provider returns no location`() {
        setField("lastKnownLocation", null)
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)

        every { locationProvider.getLastLocation(any(), any()) } answers {
            val onSuccess = firstArg<(Location?) -> Unit>()
            onSuccess(null)
        }

        invokeHandleZoneRecheckAction()

        assertFalse(getField("insidePauseZone"))
    }

    @Test
    fun `ACTION_RECHECK_ZONE exits zone on provider failure`() {
        setField("lastKnownLocation", null)
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)

        every { locationProvider.getLastLocation(any(), any()) } answers {
            val onFailure = secondArg<(Exception) -> Unit>()
            onFailure(SecurityException("Permission denied"))
        }

        invokeHandleZoneRecheckAction()

        assertFalse(getField("insidePauseZone"))
    }

    @Test
    fun `ACTION_RECHECK_ZONE provider success updates lastKnownLocation`() {
        setField("lastKnownLocation", null)
        val freshLocation = mockLocation(lat = 48.0, lon = 11.0)
        every { geofenceHelper.getPauseZone(freshLocation) } returns null

        every { locationProvider.getLastLocation(any(), any()) } answers {
            val onSuccess = firstArg<(Location?) -> Unit>()
            onSuccess(freshLocation)
        }

        invokeHandleZoneRecheckAction()

        assertEquals(freshLocation, getField<Location?>("lastKnownLocation"))
    }

    @Test
    fun `SyncManager learns whether events are sent, so a switch turned off or a GET request drops the waiting ones`() {
        setField("config", ServiceConfig(endpoint = "https://example.com", sendTransitions = true))
        invokePushConfigToSyncManager()
        verify { syncManager.updateConfig(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), sendsTransitions = true) }

        setField("config", ServiceConfig(endpoint = "https://example.com", sendTransitions = true, httpMethod = "GET"))
        invokePushConfigToSyncManager()
        verify { syncManager.updateConfig(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), sendsTransitions = false) }
    }

    @Test
    fun `SSID tracking follows only the sync wifi_ssid condition`() {
        // Reading the SSID is attributed as location access, so it must follow the condition needing it.
        setField("config", ServiceConfig(endpoint = "https://example.com", syncCondition = "wifi_ssid"))
        invokePushConfigToSyncManager()
        verify(exactly = 1) { networkMonitor.setSsidTracking(true) }

        setField("config", ServiceConfig(endpoint = "https://example.com", syncCondition = "any"))
        invokePushConfigToSyncManager()
        verify(exactly = 1) { networkMonitor.setSsidTracking(false) }

        setField("config", ServiceConfig(endpoint = "https://example.com", syncCondition = "wifi_ssid"))
        invokePushConfigToSyncManager()
        verify(exactly = 2) { networkMonitor.setSsidTracking(true) }
    }

    /** Holding the flagged callback would keep the location indicator lit. */
    @Test
    fun `a Wi-Fi network profile never turns on SSID tracking`() {
        every { profileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_WIFI_SSID)
        setField("config", ServiceConfig(endpoint = "https://example.com", syncCondition = "any"))

        invokePushConfigToSyncManager()

        verify(exactly = 0) { networkMonitor.setSsidTracking(true) }
    }

    @Test
    fun `ACTION_RECHECK_ZONE during a hold with no cached fix still applies a zone edit`() {
        setField("lastKnownLocation", null)
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        setField("isWifiPaused", true)
        every { geofenceHelper.getGeofenceById(homeGeofence.id) } returns null

        invokeHandleZoneRecheckAction()

        verify(exactly = 0) { locationProvider.getCurrentLocation(any(), any()) }
        assertFalse(getField("insidePauseZone"))
    }

    @Test
    fun `ACTION_RECHECK_ZONE during a hold still applies a zone edit, without saving a stray fix from before it`() {
        // A zone edit must take effect during a hold, or GPS stays dead until the user leaves the wifi.
        val saved = savedTimes()
        pauseAt(homeGeofence)
        setField("lastKnownLocation", mockLocation(lat = 48.0, lon = 11.0, time = 990_000L))
        invokeHandleLocationUpdate(mockLocation(time = 1_000_000L))
        setField("isWifiPaused", true)
        every { geofenceHelper.getGeofenceById(homeGeofence.id) } returns homeGeofence.copy(radius = 50.0)

        invokeHandleZoneRecheckAction()

        verify(exactly = 0) { locationProvider.getCurrentLocation(any(), any()) }
        assertFalse(getField("insidePauseZone"))
        assertEquals(listOf(989L), saved)
    }

    @Test
    fun `ACTION_RECHECK_ZONE during a motionless hold requests no fresh fix`() {
        setField("lastKnownLocation", null)
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        setField("isMotionlessPaused", true)
        val pausing = geofence("Home", pauseOnMotionless = true)
        setField("currentZoneGeofence", pausing)
        every { geofenceHelper.getGeofenceById(pausing.id) } returns pausing

        invokeHandleZoneRecheckAction()

        verify(exactly = 0) { locationProvider.getCurrentLocation(any(), any()) }
        verify(exactly = 0) { locationProvider.getLastLocation(any(), any()) }
        assertTrue(getField("insidePauseZone"))
    }

    // =========================================================================
    // #444 - restored / paused zone recheck against a fresh fix
    // =========================================================================

    @Test
    fun `recheck while paused forces a fresh fix, which is the first of the two a departure takes`() {
        pauseAt(homeGeofence)
        probeReturns(mockLocation(time = 1_000_000L))
        every { geofenceHelper.getGeofenceById(homeGeofence.id) } returns homeGeofence.copy(name = "House")

        invokeHandleZoneRecheckAction()

        verify { locationProvider.getCurrentLocation(any(), any()) }
        assertTrue(getField("insidePauseZone"))
        assertEquals("the edit applies all the same", "House", getField<String?>("currentZoneName"))

        invokeHandleLocationUpdate(mockLocation(time = 1_005_000L))

        assertFalse(getField("insidePauseZone"))
    }

    @Test
    fun `recheck while paused stays paused when the fresh fix is still inside`() {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        val fresh = mockLocation(lat = 52.50, lon = 13.40)
        every { geofenceHelper.getPauseZone(fresh) } returns homeGeofence
        every { locationProvider.getCurrentLocation(any(), any()) } answers {
            secondArg<(Location?) -> Unit>()(fresh)
        }

        invokeHandleZoneRecheckAction()

        assertTrue(getField("insidePauseZone"))
        assertEquals("Home", getField<String?>("currentZoneName"))
    }

    @Test
    fun `recheck while paused falls back to last-known when the fresh fix times out`() {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        val lastKnown = mockLocation(lat = 48.0, lon = 11.0)
        every { geofenceHelper.getPauseZone(lastKnown) } returns null
        // getCurrentLocation defaults to null (timeout) from setUp.
        lastKnownReturns(lastKnown)

        invokeHandleZoneRecheckAction()

        assertSame(lastKnown, getField<GeofenceDeparture>("pauseDeparture").firstOutside)
        assertTrue(getField("insidePauseZone"))
    }

    @Test
    fun `paused recheck throttles a second fresh probe within the min interval`() {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        val fresh = mockLocation(lat = 52.50, lon = 13.40)   // still inside -> stays paused
        every { geofenceHelper.getPauseZone(fresh) } returns homeGeofence
        every { locationProvider.getCurrentLocation(any(), any()) } answers {
            secondArg<(Location?) -> Unit>()(fresh)
        }
        every { locationProvider.getLastLocation(any(), any()) } answers {
            firstArg<(Location?) -> Unit>()(fresh)
        }

        invokeHandleZoneRecheckAction()   // first: spins the fresh probe
        invokeHandleZoneRecheckAction()   // second: throttled -> serves last-known instead

        verify(exactly = 1) { locationProvider.getCurrentLocation(any(), any()) }
        verify { locationProvider.getLastLocation(any(), any()) }
    }

    @Test
    fun `recheck while paused force-exits when the only available fix is a stale in-zone fix`() {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        // Probe times out (default getCurrentLocation stub -> null), and the last-known fix is the
        // old in-zone home fix (stale by the monotonic clock). getPauseZone returns Home for it, so
        // without the staleness guard it would re-confirm the pause - the guard must force exit instead.
        val stale = mockLocation(lat = 52.50, lon = 13.40, elapsedNanos = -(10L * 60_000L) * 1_000_000L)
        every { geofenceHelper.getPauseZone(stale) } returns homeGeofence
        every { locationProvider.getLastLocation(any(), any()) } answers {
            firstArg<(Location?) -> Unit>()(stale)
        }

        invokeHandleZoneRecheckAction()

        assertFalse("a stale in-zone fix must not re-confirm the pause", getField("insidePauseZone"))
    }

    @Test
    fun `recheck while paused force-exits when the probe returns a stale replayed fix`() {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        // A chip replays the cached in-zone fix - non-null but old by the monotonic clock - and
        // getPauseZone returns Home for it, so without the guard it would re-confirm the pause.
        val staleProbe = mockLocation(lat = 52.50, lon = 13.40, elapsedNanos = -(6L * 60_000L) * 1_000_000L)
        every { geofenceHelper.getPauseZone(staleProbe) } returns homeGeofence
        every { locationProvider.getCurrentLocation(any(), any()) } answers {
            secondArg<(Location?) -> Unit>()(staleProbe)
        }
        every { locationProvider.getLastLocation(any(), any()) } answers {
            firstArg<(Location?) -> Unit>()(null)
        }

        invokeHandleZoneRecheckAction()

        assertFalse("a stale replayed probe fix must not re-confirm the pause", getField("insidePauseZone"))
    }

    @Test
    fun `throttled paused recheck does not fabricate a departure on a stale last-known`() {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        // A fresh probe ran moments ago (SystemClock.elapsedRealtime()=0 in tests), so this recheck is
        // throttled to the stale last-known home fix. It must STAY paused, not fabricate a departure.
        setField("lastFreshProbeAtMs", 0L)
        val staleHome = mockLocation(lat = 52.50, lon = 13.40, elapsedNanos = -(10L * 60_000L) * 1_000_000L)
        every { locationProvider.getLastLocation(any(), any()) } answers {
            firstArg<(Location?) -> Unit>()(staleHome)
        }

        invokeHandleZoneRecheckAction()

        verify(exactly = 0) { locationProvider.getCurrentLocation(any(), any()) }
        assertTrue("a throttled recheck with a stale fix must not force a departure", getField("insidePauseZone"))
    }

    @Test
    fun `a restored pause with no usable fix holds and waits for the watchdog`() {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        // Fresh probe times out (default stub -> null) and last-known is unavailable, so no fix can
        // confirm a departure. The pause must hold, not force a false exit - previously a user-initiated
        // start force-exited here, unpausing at a poor-GPS home zone after a backup restore.
        every { locationProvider.getLastLocation(any(), any()) } answers {
            firstArg<(Location?) -> Unit>()(null)
        }

        invokeSetupLocationUpdates()

        assertTrue("no usable fix must hold the pause, not force a false exit", getField("insidePauseZone"))
    }

    @Test
    fun `pause watchdog does not probe while the live stream is still delivering fixes`() {
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", homeGeofence)
        setField("lastFixAtMs", 0L)   // SystemClock.elapsedRealtime()=0 in tests -> stream "just delivered"

        invokeRunPauseWatchdogTick()

        verify(exactly = 0) { locationProvider.getCurrentLocation(any(), any()) }
    }

    @Test
    fun `pause watchdog probes a quiet stream, then again for the second fix while the stream delivers`() {
        pauseAt(homeGeofence)
        setField("lastFixAtMs", -700_000L)   // sinceLastFix > 10min interval -> stream quiet
        probeReturns(mockLocation(time = 1_000_000L))
        invokeRunPauseWatchdogTick()
        assertTrue(getField("insidePauseZone"))

        // Streamed fixes the accuracy filter drops stamp lastFixAtMs, but none of them can be the second
        setField("lastFixAtMs", 0L)
        setField("lastFreshProbeAtMs", null)
        probeReturns(mockLocation(time = 1_600_000L))
        invokeRunPauseWatchdogTick()

        assertFalse(getField("insidePauseZone"))
    }

    @Test
    fun `pause watchdog stays paused when the quiet-stream probe is still inside`() {
        pauseAt(homeGeofence)
        setField("lastFixAtMs", -700_000L)
        val fresh = mockLocation(lat = 52.50, lon = 13.40)
        every { geofenceHelper.getPauseZone(fresh) } returns homeGeofence
        every { locationProvider.getCurrentLocation(any(), any()) } answers {
            secondArg<(Location?) -> Unit>()(fresh)
        }

        invokeRunPauseWatchdogTick()

        assertTrue(getField("insidePauseZone"))
        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `pause watchdog skips probing while a motionless hold has GPS stopped`() {
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", homeGeofence)
        setField("isMotionlessPaused", true)
        setField("lastFixAtMs", -700_000L)

        invokeRunPauseWatchdogTick()

        verify(exactly = 0) { locationProvider.getCurrentLocation(any(), any()) }
    }

    @Test
    fun `pause watchdog stall threshold scales with the configured interval`() {
        // 30-min interval -> stall threshold max(10min, 60min) = 60min, so an 11-min gap that would
        // trip the fixed 10-min floor must NOT probe; the watchdog respects the user's interval.
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            interval = 30 * 60_000L,
            accuracyThreshold = 50f,
            filterInaccurateLocations = true,
            syncIntervalSeconds = 0
        ))
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", homeGeofence)
        setField("lastFixAtMs", -700_000L)   // ~11.6 min: past the 10-min floor, well under 60min

        invokeRunPauseWatchdogTick()

        verify(exactly = 0) { locationProvider.getCurrentLocation(any(), any()) }
    }

    // =========================================================================
    // Active-stream stall recovery
    // =========================================================================

    @Test
    fun `re-registers the location stream after it goes quiet while active`() = runServiceTest {
        // The pause watchdog only probes inside a zone, so a stream that dies while active
        // otherwise stays dead
        setField("locationUpdateCallback", mockk<LocationUpdateCallback>(relaxed = true))
        setField("lastFixAtUptimeMs", -700_000L) // ~11.6 min awake, past the 10-min floor

        invokeRecoverStalledStream()

        verify { locationProvider.removeLocationUpdates(any()) }
        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `tolerates a doze-length gap on a short interval`() = runServiceTest {
        // Several minutes without a fix is normal on a 5s interval; the floor keeps that from
        // reading as a fault
        setField("locationUpdateCallback", mockk<LocationUpdateCallback>(relaxed = true))
        setField("lastFixAtUptimeMs", -420_000L) // 7 min awake

        invokeRecoverStalledStream()

        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `does not count a night of deep sleep as silence`() = runServiceTest {
        // 8h of wall clock but no awake time: the phone was suspended, so it produced no fixes
        // by design
        setField("locationUpdateCallback", mockk<LocationUpdateCallback>(relaxed = true))
        setField("lastFixAtMs", -8 * 60 * 60_000L)
        setField("lastFixAtUptimeMs", -10_000L)

        invokeRecoverStalledStream()

        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `does not re-register while system location is switched off`() = runServiceTest {
        // The OS hands out no fixes while location is off, and the request survives the toggle
        every { deviceInfoHelper.isLocationEnabled() } returns false
        setField("locationUpdateCallback", mockk<LocationUpdateCallback>(relaxed = true))
        setField("lastFixAtUptimeMs", -700_000L)

        invokeRecoverStalledStream()

        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `the 5-minute loop is what drives stall recovery`() = runServiceTest {
        // Nothing else probes a stream that died while active, so if this loop stops calling
        // recoverStalledStream the stall is never noticed
        setField("locationUpdateCallback", mockk<LocationUpdateCallback>(relaxed = true))
        setField("lastFixAtUptimeMs", -700_000L)
        invokeStartTrackingHeartbeatLogger()

        advanceTimeBy(5 * 60_000L + 1)
        runCurrent()

        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
        assertTrue("and it has to keep ticking afterwards", getField<Job?>("trackingHeartbeatJob")?.isActive == true)
    }

    @Test
    fun `heartbeat logger survives a pause stopping the stream`() = runServiceTest {
        // Every pause path goes through stopLocationUpdates, and a pause is a state worth logging
        invokeStartTrackingHeartbeatLogger()

        invokeStopLocationUpdates()

        assertTrue(
            "a pause must not silence the diagnostic that explains the pause",
            getField<Job?>("trackingHeartbeatJob")?.isActive == true
        )
    }

    @Test
    fun `starting the heartbeat logger twice keeps the original loop`() = runServiceTest {
        // onStartCommand re-enters often; a restart would reset the interval before it ever fires
        invokeStartTrackingHeartbeatLogger()
        val first = getField<Job?>("trackingHeartbeatJob")

        invokeStartTrackingHeartbeatLogger()

        assertSame("second call must be a no-op", first, getField<Job?>("trackingHeartbeatJob"))
        assertTrue(first?.isActive == true)
    }

    /** Stands in for the API 31+ framework class, which deniedStartCause matches by simple name. */
    private class ForegroundServiceStartNotAllowedException : IllegalStateException()

    @Test
    fun `a denied start names which failure it was`() = runServiceTest {
        // A start refused at boot reaches no one, so the log is the only place the two causes can
        // still be told apart afterwards
        assertEquals(
            "background start not allowed",
            invokeDeniedStartCause(ForegroundServiceStartNotAllowedException())
        )
        assertTrue(invokeDeniedStartCause(SecurityException("nope")).contains("permission"))
        assertEquals("IllegalArgumentException", invokeDeniedStartCause(IllegalArgumentException("odd")))
    }

    @Test
    fun `leaves a healthy stream alone`() = runServiceTest {
        setField("locationUpdateCallback", mockk<LocationUpdateCallback>(relaxed = true))
        setField("lastFixAtUptimeMs", -10_000L) // 10s since the last fix

        invokeRecoverStalledStream()

        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `does not re-register while paused in a zone`() = runServiceTest {
        // A zone pause stops fixes on purpose, and the pause watchdog owns that resume
        setField("locationUpdateCallback", mockk<LocationUpdateCallback>(relaxed = true))
        setField("insidePauseZone", true)
        setField("lastFixAtUptimeMs", -700_000L)

        invokeRecoverStalledStream()

        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `stall threshold scales with the configured interval`() = runServiceTest {
        // 30-min interval -> threshold max(10min, 150min), so an 11-min gap is normal, not a stall
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            interval = 30 * 60_000L,
            accuracyThreshold = 50f,
            filterInaccurateLocations = true,
            syncIntervalSeconds = 0
        ))
        setField("locationUpdateCallback", mockk<LocationUpdateCallback>(relaxed = true))
        setField("lastFixAtUptimeMs", -700_000L)

        invokeRecoverStalledStream()

        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `handleLocationUpdate while paused rejects hallucinated outliers instead of fabricating an exit`() = testScope.runTest {
        // Teleport-signature fixes (huge implied speed, ~0 chip speed) land outside the radius but
        // must not fake a departure - the jump filter stays active while paused.
        // 500m in 2s stays under the impossible-travel limit, so only the jump filter can drop them.
        val prev = mockLocation(lat = 52.50, lon = 13.40, time = 1_000_000L, distanceTo = 500f)
        setField("lastKnownLocation", prev)
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)

        for (time in listOf(1_002_000L, 1_004_000L)) {
            invokeHandleLocationUpdate(mockLocation(lat = 48.0, lon = 11.0, speed = 1f, hasSpeed = true, time = time))
        }

        assertTrue("paused zone must not exit on hallucinated outliers", getField("insidePauseZone"))
        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `handleLocationUpdate while paused exits on a genuine departure the min-distance filter would drop`() = testScope.runTest {
        // While paused the min-distance filter is bypassed so small steps out of the zone still
        // reach the zone-exit check, which enforces the actual radius (#444).
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            interval = 5000L,
            minUpdateDistance = 50f,
            accuracyThreshold = 50f,
            filterInaccurateLocations = true,
            syncIntervalSeconds = 0
        ))
        val prev = mockLocation(lat = 52.50, lon = 13.40, time = 1_000_000L, distanceTo = 30f)
        setField("lastKnownLocation", prev)
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)

        // 30m steps (< 50m min-distance) outside the radius, no chip speed -> jump filter N/A.
        for (time in listOf(1_020_000L, 1_040_000L)) {
            invokeHandleLocationUpdate(mockLocation(lat = 52.49, lon = 13.39, hasSpeed = false, time = time, distanceTo = 30f))
        }

        assertFalse("a sub-min-distance departure must still exit while paused", getField("insidePauseZone"))
    }

    @Test
    fun `a fix the distance filter drops still refreshes the notification with its time`() = testScope.runTest {
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            interval = 5000L,
            minUpdateDistance = 50f,
            accuracyThreshold = 50f,
            filterInaccurateLocations = true,
            syncIntervalSeconds = 0
        ))
        setField("lastKnownLocation", mockLocation(lat = 52.0, lon = 13.0, time = 1_000_000L, distanceTo = 5f))

        invokeHandleLocationUpdate(mockLocation(lat = 52.00004, lon = 13.0, time = 1_020_000L))

        verify { notificationHelper.update(match { it.hasFix && it.lastFixMs == 1_020_000L }, false) }
        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `the first accepted fix flips Searching for GPS to Tracking after the save`() = testScope.runTest {
        setField("lastKnownLocation", null)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(mockLocation())

        verifyOrder {
            notificationHelper.update(match { !it.hasFix }, false)
            notificationHelper.update(match { it.hasFix }, false)
        }
    }

    // =========================================================================
    // enterPauseZone / exitPauseZone state transitions
    // =========================================================================

    @Test
    fun `enterPauseZone sets state and sends event`() {
        val location = mockLocation()
        setField("lastKnownLocation", location)

        invokeEnterPauseZone(homeGeofence)

        assertTrue(getField("insidePauseZone"))
        assertEquals("Home", getField<String?>("currentZoneName"))
        assertEquals(homeGeofence, getField<GeofenceHelper.Geofence?>("currentZoneGeofence"))
        verify { LocationServiceModule.sendPauseZoneEvent(true, "Home") }
    }

    @Test
    fun `entering a zone ends a pending entry delay for it, so the delay cannot enter a second time`() {
        val delay = Job()
        setField("pendingPauseZone", homeGeofence)
        setField("entryDelayJob", delay)

        invokeEnterPauseZone(homeGeofence)

        assertNull(getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
        assertTrue(delay.isCancelled)
    }

    @Test
    fun `enterPauseZone does not save anchor on entry`() = testScope.runTest {
        val location = mockLocation()
        setField("lastKnownLocation", location)

        invokeEnterPauseZone(homeGeofence)

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `saveAnchorPoint skips when config not initialized`() = testScope.runTest {
        // Reset config to uninitialized (lateinit backs to null at JVM level)
        setField("config", null)

        invokeSaveAnchorPoint(homeGeofence)

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        verify { AppLogger.w("LocationService", match { it.contains("Config not yet initialized") }) }
    }

    @Test
    fun `enterPauseZone updates notification with paused status`() {
        val location = mockLocation(lat = 52.0, lon = 13.0)
        setField("lastKnownLocation", location)

        invokeEnterPauseZone(officeGeofence)

        verify { notificationHelper.update(match { it.isPaused && it.hasFix }, forceUpdate = true) }
    }

    @Test
    fun `enterPauseZone handles null lastKnownLocation`() {
        setField("lastKnownLocation", null)

        invokeEnterPauseZone(homeGeofence)

        verify { notificationHelper.update(match { it.isPaused && !it.hasFix }, forceUpdate = true) }
    }

    @Test
    fun `exitPauseZone clears state and sends event`() {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)

        invokeExitPauseZone()

        assertFalse(getField("insidePauseZone"))
        assertNull(getField<String?>("currentZoneName"))
        assertNull(getField<GeofenceHelper.Geofence?>("currentZoneGeofence"))
        verify { LocationServiceModule.sendPauseZoneEvent(false, "Home") }
    }

    @Test
    fun `exitPauseZone saves anchor point from stored geofence`() = testScope.runTest {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)

        invokeExitPauseZone()

        verify { dbHelper.saveLocation(
            latitude = homeGeofence.lat,
            longitude = homeGeofence.lon,
            accuracy = 0.0,
            altitude = null,
            speed = null,
            bearing = null,
            battery = 80,
            battery_status = 2,
            timestamp = any()
        ) }
    }

    @Test
    fun `anchor point timestamp is 1s before lastKnownLocation`() = testScope.runTest {
        val location = mockLocation(lat = 52.1, lon = 13.1)
        every { location.time } returns 1774863384000L // 09:36:24

        setField("lastKnownLocation", location)
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)

        invokeExitPauseZone()

        val expectedTimestamp = (1774863384000L - 1000L) / 1000L
        verify { dbHelper.saveLocation(
            latitude = homeGeofence.lat,
            longitude = homeGeofence.lon,
            accuracy = 0.0,
            altitude = null,
            speed = null,
            bearing = null,
            battery = 80,
            battery_status = 2,
            timestamp = expectedTimestamp
        ) }
    }

    @Test
    fun `exitPauseZone skips anchor when no stored geofence`() = testScope.runTest {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", null)

        invokeExitPauseZone()

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `exitPauseZone updates notification without paused status`() {
        val location = mockLocation(lat = 52.0, lon = 13.0)
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        setField("lastKnownLocation", location)

        invokeExitPauseZone()

        verify { notificationHelper.update(match { !it.isPaused }, forceUpdate = true) }
    }

    @Test
    fun `zone transition enter then exit restores clean state`() {
        invokeEnterPauseZone(homeGeofence)
        assertTrue(getField("insidePauseZone"))

        invokeExitPauseZone()
        assertFalse(getField("insidePauseZone"))
        assertNull(getField<String?>("currentZoneName"))
        assertNull(getField<GeofenceHelper.Geofence?>("currentZoneGeofence"))
    }

    @Test
    fun `zone change from one zone to another updates name`() {
        invokeEnterPauseZone(homeGeofence)
        assertEquals("Home", getField<String?>("currentZoneName"))

        invokeEnterPauseZone(officeGeofence)
        assertEquals("Office", getField<String?>("currentZoneName"))
        assertTrue(getField("insidePauseZone"))
    }

    @Test
    fun `enterPauseZone never saves anchor on zone entry`() = testScope.runTest {
        val location = mockLocation()
        setField("lastKnownLocation", location)

        invokeEnterPauseZone(homeGeofence)
        invokeEnterPauseZone(officeGeofence)

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    // =========================================================================
    // recheckZoneWithLocation - zone recheck state machine
    // =========================================================================

    @Test
    fun `recheckZone starts entry delay when not currently in zone`() {
        setField("insidePauseZone", false)
        val location = mockLocation()
        every { geofenceHelper.getPauseZone(location) } returns parkGeofence

        invokeRecheckZoneWithLocation(location)

        assertFalse(getField("insidePauseZone"))
        assertEquals(parkGeofence, getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
    }

    @Test
    fun `recheckZone ends the pause with one fix once the zone no longer pauses, even at its centre`() {
        pauseAt(homeGeofence)
        every { geofenceHelper.getGeofenceById(homeGeofence.id) } returns null

        invokeRecheckZoneWithLocation(mockLocation(lat = homeGeofence.lat, lon = homeGeofence.lon))

        assertFalse(getField("insidePauseZone"))
    }

    @Test
    fun `renaming the zone you are in keeps the pause and passes the new name on`() {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        val location = mockLocation()
        every { geofenceHelper.getPauseZone(location) } returns homeGeofence.copy(name = "Flat")

        invokeRecheckZoneWithLocation(location)

        assertTrue(getField("insidePauseZone"))
        assertNull(getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
        verify { dbHelper.saveSetting(SettingsKeys.PAUSE_ZONE_NAME, "Flat") }
        verify { LocationServiceModule.sendPauseZoneEvent(true, "Flat", null) }
    }

    @Test
    fun `renaming the zone during a hold without a fix passes the new name on`() {
        setField("lastKnownLocation", null)
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence.copy(pauseOnMotionless = true))
        setField("isMotionlessPaused", true)
        every { geofenceHelper.getGeofenceById(homeGeofence.id) } returns
            homeGeofence.copy(name = "Flat", pauseOnMotionless = true)

        invokeHandleZoneRecheckAction()

        assertTrue(getField("insidePauseZone"))
        verify { LocationServiceModule.sendPauseZoneEvent(true, "Flat", "motionless") }
    }

    @Test
    fun `a second zone of the same name is another zone`() {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        val other = officeGeofence.copy(name = "Home")
        val location = mockLocation()
        every { geofenceHelper.getPauseZone(location) } returns other

        invokeRecheckZoneWithLocation(location)

        assertEquals(other, getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
    }

    @Test
    fun `a fix in a second zone of the same name starts its entry delay`() {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        val other = officeGeofence.copy(name = "Home")
        every { geofenceHelper.getPauseZone(any()) } returns other

        invokeHandleLocationUpdate(mockLocation())

        assertEquals(other, getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
    }

    @Test
    fun `entering a zone without the holds of the one before it brings GPS back`() = runServiceTest {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence.copy(pauseOnMotionless = true))
        setField("isMotionlessPaused", true)
        setField("isWifiPaused", true)

        invokeEnterPauseZone(officeGeofence)

        assertFalse(getField("isMotionlessPaused"))
        assertFalse(getField("isWifiPaused"))
        verify { GeofenceHeartbeatScheduler.cancel(any()) }
        verify { LocationServiceModule.sendPauseZoneEvent(true, "Office", null) }
        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `a motionless hold carries over into a zone that has it too`() = runServiceTest {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence.copy(pauseOnMotionless = true))
        setField("isMotionlessPaused", true)

        invokeEnterPauseZone(officeGeofence.copy(pauseOnMotionless = true))

        assertTrue(getField("isMotionlessPaused"))
        verify { LocationServiceModule.sendPauseZoneEvent(true, "Office", "motionless") }
        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `coming back before the next zone's delay ends stays in the zone`() {
        for (comeBack in listOf(::invokeHandleLocationUpdate, ::invokeRecheckZoneWithLocation)) {
            setField("insidePauseZone", true)
            setField("currentZoneName", "Home")
            setField("currentZoneGeofence", homeGeofence)
            setField("pendingPauseZone", officeGeofence)
            every { geofenceHelper.getPauseZone(any()) } returns homeGeofence

            comeBack(mockLocation())

            assertNull(getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
        }
    }

    @Test
    fun `recheckZone starts entry delay when moving between zones`() {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        val location = mockLocation()
        every { geofenceHelper.getPauseZone(location) } returns officeGeofence

        invokeRecheckZoneWithLocation(location)

        // Still in Home until delay fires
        assertTrue(getField("insidePauseZone"))
        assertEquals("Home", getField<String?>("currentZoneName"))
        assertEquals(officeGeofence, getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
    }

    @Test
    fun `recheckZone zone-to-zone transition starts delay for new zone`() = testScope.runTest {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        val location = mockLocation()
        every { geofenceHelper.getPauseZone(location) } returns officeGeofence

        clearMocks(dbHelper, answers = false)

        invokeRecheckZoneWithLocation(location)

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        // Still in Home - delay pending for Office
        assertEquals("Home", getField<String?>("currentZoneName"))
        assertEquals(officeGeofence, getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
    }

    @Test
    fun `recheckZone updates notification when staying in same zone`() {
        // Without a stream the recheck resumes GPS, which posts the same update.
        setField("locationUpdateCallback", mockk<LocationUpdateCallback>(relaxed = true))
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)
        val location = mockLocation(lat = 52.0, lon = 13.0)
        every { geofenceHelper.getPauseZone(location) } returns homeGeofence

        invokeRecheckZoneWithLocation(location)

        verify { notificationHelper.update(match { it.isPaused }, forceUpdate = true) }
        verify { LocationServiceModule.sendPauseZoneEvent(true, "Home", null) }
    }

    @Test
    fun `recheckZone sends wifi pause reason when wifi paused in same zone`() {
        val wifiGeofence = geofence("Home", 52.50, 13.40, 150.0, pauseOnWifi = true)
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", wifiGeofence)
        setField("isWifiPaused", true)
        setField("wifiCallback", mockk<android.net.ConnectivityManager.NetworkCallback>(relaxed = true))
        val location = mockLocation(lat = 52.0, lon = 13.0)
        every { geofenceHelper.getPauseZone(location) } returns wifiGeofence

        invokeRecheckZoneWithLocation(location)

        verify { LocationServiceModule.sendPauseZoneEvent(true, "Home", "wifi") }
    }

    @Test
    fun `recheckZone sends motionless pause reason when motionless paused in same zone`() {
        val motionlessGeofence = geofence("Home", 52.50, 13.40, 150.0, pauseOnMotionless = true)
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", motionlessGeofence)
        setField("isMotionlessPaused", true)
        val location = mockLocation(lat = 52.0, lon = 13.0)
        every { geofenceHelper.getPauseZone(location) } returns motionlessGeofence

        invokeRecheckZoneWithLocation(location)

        verify { LocationServiceModule.sendPauseZoneEvent(true, "Home", "motionless") }
    }

    @Test
    fun `recheckZone sends wifi reason when both wifi and motionless paused`() {
        val bothGeofence = geofence("Home", 52.50, 13.40, 150.0, pauseOnWifi = true, pauseOnMotionless = true)
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", bothGeofence)
        setField("isWifiPaused", true)
        setField("isMotionlessPaused", true)
        setField("wifiCallback", mockk<android.net.ConnectivityManager.NetworkCallback>(relaxed = true))
        val location = mockLocation(lat = 52.0, lon = 13.0)
        every { geofenceHelper.getPauseZone(location) } returns bothGeofence

        invokeRecheckZoneWithLocation(location)

        verify { LocationServiceModule.sendPauseZoneEvent(true, "Home", "wifi") }
    }

    @Test
    fun `recheckZone updates notification when not in any zone`() {
        setField("insidePauseZone", false)
        val location = mockLocation(lat = 52.0, lon = 13.0)
        every { geofenceHelper.getPauseZone(location) } returns null

        invokeRecheckZoneWithLocation(location)

        verify { notificationHelper.update(match { !it.isPaused }, forceUpdate = true) }
    }

    // =========================================================================
    // startEntryDelay / cancelEntryDelay
    // =========================================================================

    @Test
    fun `startEntryDelay sets pendingPauseZone without entering zone`() {
        invokeStartEntryDelay(homeGeofence)

        assertFalse(getField("insidePauseZone"))
        assertEquals(homeGeofence, getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
        assertNotNull(getField<Job?>("entryDelayJob"))
    }

    @Test
    fun `startEntryDelay enters zone after delay completes`() = testScope.runTest {
        invokeStartEntryDelay(homeGeofence)

        assertFalse(getField("insidePauseZone"))

        advanceTimeBy((5000L * 3.5 + 1).toLong())

        assertTrue(getField("insidePauseZone"))
        assertEquals("Home", getField<String?>("currentZoneName"))
        assertNull(getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
        verify { LocationServiceModule.sendPauseZoneEvent(true, "Home") }
    }

    @Test
    fun `startEntryDelay does not enter zone if pendingPauseZone cleared before timer fires`() = testScope.runTest {
        invokeStartEntryDelay(homeGeofence)
        setField("pendingPauseZone", null)

        advanceTimeBy((5000L * 3.5 + 1).toLong())

        assertFalse(getField("insidePauseZone"))
        verify(exactly = 0) { LocationServiceModule.sendPauseZoneEvent(true, any()) }
    }

    @Test
    fun `startEntryDelay cancels previous delay when called again`() {
        invokeStartEntryDelay(homeGeofence)
        val firstJob: Job? = getField("entryDelayJob")

        invokeStartEntryDelay(officeGeofence)

        assertTrue(firstJob?.isCancelled == true)
        assertEquals(officeGeofence, getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
    }

    // Every fix inside the zone calls it again.
    @Test
    fun `startEntryDelay keeps the running delay when asked again for the same zone`() {
        invokeStartEntryDelay(homeGeofence)
        val firstJob: Job? = getField("entryDelayJob")

        invokeStartEntryDelay(homeGeofence)

        assertSame(firstJob, getField<Job?>("entryDelayJob"))
        assertFalse(firstJob?.isCancelled == true)
    }

    @Test
    fun `a zone edited during the entry delay is entered as edited, on time`() = testScope.runTest {
        invokeStartEntryDelay(homeGeofence)
        val firstJob: Job? = getField("entryDelayJob")

        invokeStartEntryDelay(homeGeofence.copy(name = "Flat", heartbeatIntervalMinutes = 30))
        assertSame(firstJob, getField<Job?>("entryDelayJob"))
        advanceTimeBy((5000L * 3.5 + 1).toLong())

        assertEquals("Flat", getField<String?>("currentZoneName"))
        assertEquals(30, getField<GeofenceHelper.Geofence?>("currentZoneGeofence")!!.heartbeatIntervalMinutes)
    }

    @Test
    fun `cancelEntryDelay clears pendingPauseZone and job`() {
        invokeStartEntryDelay(homeGeofence)

        invokeCancelEntryDelay()

        assertNull(getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
        assertNull(getField<Job?>("entryDelayJob"))
    }

    @Test
    fun `cancelEntryDelay updates notification`() {
        invokeStartEntryDelay(homeGeofence)
        val loc = mockLocation(lat = 52.0, lon = 13.0)
        setField("lastKnownLocation", loc)

        invokeCancelEntryDelay()

        verify { notificationHelper.update(match { !it.isPaused }, forceUpdate = true) }
    }

    @Test
    fun `handleLocationUpdate cancels delay when leaving zone mid-delay`() = testScope.runTest {
        setField("pendingPauseZone", homeGeofence)
        val mockJob = mockk<Job>(relaxed = true)
        setField("entryDelayJob", mockJob)
        every { geofenceHelper.getPauseZone(any()) } returns null
        val location = mockLocation()
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify { mockJob.cancel() }
        assertNull(getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
    }

    @Test
    fun `handleLocationUpdate bypasses distance filter during entry delay`() = testScope.runTest {
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            interval = 5000L,
            minUpdateDistance = 50f,
            filterInaccurateLocations = false
        ))
        val prev = mockLocation(distanceTo = 10f)
        setField("lastKnownLocation", prev)
        setField("pendingPauseZone", homeGeofence)
        every { geofenceHelper.getPauseZone(any()) } returns homeGeofence
        val location = mockLocation(distanceTo = 10f)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeHandleLocationUpdate(location)

        verify { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    // =========================================================================
    // applyProfileConfig - dynamic config switching
    // =========================================================================

    @Test
    fun `applyProfileConfig updates service config`() {
        invokeApplyProfileConfig(interval = 2000L, distance = 10f, syncInterval = 60)

        val config = getField<ServiceConfig>("config")
        assertEquals(2000L, config.interval)
        assertEquals(10f, config.minUpdateDistance)
        assertEquals(60, config.syncIntervalSeconds)
    }

    @Test
    fun `a profile switch carries its accuracy threshold and a switch without one brings the global filter back`() = runServiceTest {
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeApplyProfileConfig(interval = 2000L, distance = 0f, syncInterval = 0, accuracyThreshold = 200f)
        invokeHandleLocationUpdate(mockLocation(accuracy = 75f))
        verify(exactly = 1) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }

        invokeApplyProfileConfig(interval = 5000L, distance = 0f, syncInterval = 0, accuracyThreshold = null)
        invokeHandleLocationUpdate(mockLocation(lat = 52.53, accuracy = 75f))
        verify(exactly = 1) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `a profile switch with the last fix inside a zone starts the entry delay instead of pausing at once`() {
        setField("insidePauseZone", false)
        val atHome = mockLocation()
        every { geofenceHelper.getPauseZone(atHome) } returns homeGeofence
        every { locationProvider.getLastLocation(any(), any()) } answers {
            firstArg<(Location?) -> Unit>()(atHome)
        }

        invokeApplyProfileConfig(interval = 300_000L, distance = 0f, syncInterval = 0)

        assertFalse(getField("insidePauseZone"))
        assertEquals(homeGeofence, getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
    }

    @Test
    fun `applyProfileConfig arms the stationary heartbeat for a stationary profile`() {
        invokeApplyProfileConfig(
            interval = 2000L, distance = 0f, syncInterval = 0,
            conditionType = ProfileConstants.CONDITION_STATIONARY
        )

        assertTrue(getField("stationaryHeartbeatArmed"))
    }

    @Test
    fun `applyProfileConfig forces the distance filter to 0 for a stationary profile`() {
        invokeApplyProfileConfig(
            interval = 2000L, distance = 5f, syncInterval = 0,
            conditionType = ProfileConstants.CONDITION_STATIONARY
        )

        assertEquals(0f, getField<ServiceConfig>("config").minUpdateDistance)
    }

    @Test
    fun `applyProfileConfig disarms the stationary heartbeat for a non-stationary profile`() {
        invokeApplyProfileConfig(
            interval = 2000L, distance = 0f, syncInterval = 0,
            conditionType = ProfileConstants.CONDITION_STATIONARY
        )
        invokeApplyProfileConfig(interval = 5000L, distance = 0f, syncInterval = 0, conditionType = "")

        assertFalse(getField("stationaryHeartbeatArmed"))
    }

    @Test
    fun `stationary heartbeat fired is a no-op when not armed`() {
        invokeStationaryHeartbeatFired()

        assertFalse(getField("stationaryHeartbeatArmed"))
    }

    @Test
    fun `applyProfileConfig preserves non-profile config fields`() {
        setField("config", ServiceConfig(
            endpoint = "https://my-server.com",
            interval = 5000L,
            minUpdateDistance = 0f,
            accuracyThreshold = 100f,
            filterInaccurateLocations = true,
            httpMethod = "GET"
        ))

        invokeApplyProfileConfig(interval = 2000L, distance = 5f, syncInterval = 30)

        val config = getField<ServiceConfig>("config")
        assertEquals("https://my-server.com", config.endpoint)
        assertEquals(100f, config.accuracyThreshold)
        assertTrue(config.filterInaccurateLocations)
        assertEquals("GET", config.httpMethod)
    }

    @Test
    fun `applyProfileConfig updates sync manager with new config`() {
        setField("authHeaders", mapOf("Authorization" to "Bearer token"))
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            retryIntervalSeconds = 60,
            isOfflineMode = true,
            syncCondition = "wifi_any",
            syncSsid = "",
            httpMethod = "GET"
        ))

        invokeApplyProfileConfig(interval = 2000L, distance = 5f, syncInterval = 30)

        verify { syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 30,
            retryIntervalSeconds = 60,
            isOfflineMode = true,
            syncCondition = "wifi_any",
            syncSsid = "",
            authHeaders = mapOf("Authorization" to "Bearer token"),
            httpMethod = "GET"
        ) }
    }

    // A setup import saves the new server's token and its profiles before it restarts tracking.
    @Test
    fun `a profile switch keeps the credentials of the endpoint in use until the next start`() {
        mockkObject(ServiceConfig.Companion)
        try {
            every { ServiceConfig.fromDatabase(any()) } returns ServiceConfig(endpoint = "https://old.example")
            every { secureStorage.getAuthHeaders() } returns mapOf("Authorization" to "old")
            invokeLoadConfigFromIntent(null)
            every { secureStorage.getAuthHeaders() } returns mapOf("Authorization" to "new")

            invokeApplyProfileConfig(interval = 2000L, distance = 5f, syncInterval = 30)

            verify { syncManager.updateConfig(
                "https://old.example", 30, any(), any(), any(), any(), mapOf("Authorization" to "old"), any(), any(), any(), any()
            ) }
        } finally {
            unmockkObject(ServiceConfig.Companion)
        }
    }

    @Test
    fun `applyProfileConfig restarts location updates`() = runServiceTest {
        val oldCallback = mockk<LocationUpdateCallback>(relaxed = true)
        setField("locationUpdateCallback", oldCallback)

        invokeApplyProfileConfig(interval = 2000L, distance = 5f, syncInterval = 30)

        verify { locationProvider.removeLocationUpdates(oldCallback) }
        verify { locationProvider.requestLocationUpdates(2000L, 5f, any(), any(), any()) }
    }

    @Test
    fun `applyProfileConfig forces notification update`() {
        invokeApplyProfileConfig(interval = 2000L, distance = 5f, syncInterval = 30)

        verify { notificationHelper.update(any(), forceUpdate = true) }
    }

    @Test
    fun `a profile switch keeps a pending entry delay running`() {
        val mockJob = mockk<Job>(relaxed = true)
        setField("entryDelayJob", mockJob)
        setField("pendingPauseZone", homeGeofence)
        val atHome = mockLocation()
        every { geofenceHelper.getPauseZone(atHome) } returns homeGeofence
        every { locationProvider.getLastLocation(any(), any()) } answers { firstArg<(Location?) -> Unit>()(atHome) }

        invokeApplyProfileConfig(interval = 2000L, distance = 5f, syncInterval = 30)
        invokeApplyProfileConfig(interval = 300_000L, distance = 0f, syncInterval = 0)

        verify(exactly = 0) { mockJob.cancel() }
        assertSame(mockJob, getField<Job?>("entryDelayJob"))
        assertEquals(homeGeofence, getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
        assertFalse(getField("insidePauseZone"))
    }

    // The GMS last fix can arrive after the delay has already paused.
    @Test
    fun `a last fix that lands after the entry delay paused starts no second delay`() {
        setField("insidePauseZone", false)
        val atHome = mockLocation()
        every { geofenceHelper.getPauseZone(atHome) } returns homeGeofence
        val onSuccess = slot<(Location?) -> Unit>()
        every { locationProvider.getLastLocation(capture(onSuccess), any()) } just Runs

        invokeApplyProfileConfig(interval = 300_000L, distance = 0f, syncInterval = 0)
        setField("insidePauseZone", true)
        setField("pendingPauseZone", null)
        onSuccess.captured(atHome)

        assertNull(getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
        assertNull(getField<Job?>("entryDelayJob"))
    }

    @Test
    fun `a full start with a fresh fix inside a zone pauses at once`() {
        setField("insidePauseZone", false)
        val atHome = mockLocation()
        every { geofenceHelper.getPauseZone(atHome) } returns homeGeofence
        every { locationProvider.getLastLocation(any(), any()) } answers { firstArg<(Location?) -> Unit>()(atHome) }

        invokeSetupLocationUpdates(skipEntryDelay = true)

        assertTrue(getField("insidePauseZone"))
    }

    @Test
    fun `applyProfileConfig cancels pending locationRestartJob`() {
        val mockJob = mockk<Job>(relaxed = true)
        setField("locationRestartJob", mockJob)

        invokeApplyProfileConfig(interval = 2000L, distance = 5f, syncInterval = 30)

        verify { mockJob.cancel() }
        assertNull(getField<Job?>("locationRestartJob"))
    }

    // =========================================================================
    // OS-level distance filter bypass for location-dependent profiles
    // =========================================================================

    @Test
    fun `setupLocationUpdates passes configured distance when no location-dependent profile enabled`() {
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            interval = 5000L,
            minUpdateDistance = 50f,
            filterInaccurateLocations = false
        ))
        every { profileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_CHARGING)

        invokeSetupLocationUpdates()

        verify { locationProvider.requestLocationUpdates(5000L, 50f, any(), any(), any()) }
        assertFalse(getField("lastRequestedBypassOsFilter"))
    }

    @Test
    fun `setupLocationUpdates passes the configured accuracy mode`() {
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            interval = 5000L,
            minUpdateDistance = 0f,
            accuracyMode = LocationAccuracy.BALANCED
        ))
        every { profileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_CHARGING)

        invokeSetupLocationUpdates()

        verify { locationProvider.requestLocationUpdates(5000L, 0f, LocationAccuracy.BALANCED, any(), any()) }
    }

    @Test
    fun `setupLocationUpdates passes zero when a speed_above profile is enabled`() {
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            interval = 5000L,
            minUpdateDistance = 50f,
            filterInaccurateLocations = false
        ))
        every { profileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_SPEED_ABOVE)

        invokeSetupLocationUpdates()

        verify { locationProvider.requestLocationUpdates(5000L, 0f, any(), any(), any()) }
        assertTrue(getField("lastRequestedBypassOsFilter"))
    }

    @Test
    fun `setupLocationUpdates passes zero when a speed_below profile is enabled`() {
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            interval = 5000L,
            minUpdateDistance = 50f,
            filterInaccurateLocations = false
        ))
        every { profileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_SPEED_BELOW)

        invokeSetupLocationUpdates()

        verify { locationProvider.requestLocationUpdates(5000L, 0f, any(), any(), any()) }
    }

    @Test
    fun `setupLocationUpdates passes zero when a stationary profile is enabled`() {
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            interval = 5000L,
            minUpdateDistance = 50f,
            filterInaccurateLocations = false
        ))
        every { profileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_STATIONARY)

        invokeSetupLocationUpdates()

        verify { locationProvider.requestLocationUpdates(5000L, 0f, any(), any(), any()) }
    }

    @Test
    fun `handleRecheckProfiles restarts updates when effective OS filter flips to bypassed`() = runServiceTest {
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            interval = 5000L,
            minUpdateDistance = 50f,
            filterInaccurateLocations = false
        ))
        val existingCallback = mockk<LocationUpdateCallback>(relaxed = true)
        setField("locationUpdateCallback", existingCallback)
        setField("lastRequestedBypassOsFilter", false)
        every { profileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_SPEED_ABOVE)

        invokeHandleRecheckProfiles()

        verify { locationProvider.removeLocationUpdates(existingCallback) }
        verify { locationProvider.requestLocationUpdates(5000L, 0f, any(), any(), any()) }
    }

    @Test
    fun `handleRecheckProfiles does not restart when effective OS filter unchanged`() {
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            interval = 5000L,
            minUpdateDistance = 50f,
            filterInaccurateLocations = false
        ))
        val existingCallback = mockk<LocationUpdateCallback>(relaxed = true)
        setField("locationUpdateCallback", existingCallback)
        setField("lastRequestedBypassOsFilter", false)
        every { profileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_CHARGING)

        invokeHandleRecheckProfiles()

        verify(exactly = 0) { locationProvider.removeLocationUpdates(any()) }
        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `handleRecheckProfiles does not restart when not tracking`() {
        setField("locationUpdateCallback", null)
        setField("lastRequestedBypassOsFilter", false)
        every { profileManager.getNeededConditionTypes() } returns setOf(ProfileConstants.CONDITION_SPEED_ABOVE)

        invokeHandleRecheckProfiles()

        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    // =========================================================================
    // onDestroy - cleanup
    // =========================================================================

    @Test
    fun `onDestroy stops condition monitor`() {
        invokeOnDestroy()

        verify { conditionMonitor.stop() }
    }

    @Test
    fun `onDestroy removes location updates`() {
        val callback = mockk<LocationUpdateCallback>(relaxed = true)
        setField("locationUpdateCallback", callback)

        invokeOnDestroy()

        verify { locationProvider.removeLocationUpdates(callback) }
    }

    @Test
    fun `onDestroy stops periodic sync`() {
        invokeOnDestroy()

        verify { syncManager.stopPeriodicSync() }
    }

    @Test
    fun `onDestroy cancels service scope`() {
        val scope = getField<CoroutineScope?>("serviceScope")
        assertTrue(scope!!.isActive)

        invokeOnDestroy()

        assertFalse(scope.isActive)
        assertNull(getField<CoroutineScope?>("serviceScope"))
    }

    @Test
    fun `onDestroy cancels entry delay job`() {
        val mockJob = mockk<Job>(relaxed = true)
        setField("entryDelayJob", mockJob)
        setField("pendingPauseZone", homeGeofence)

        invokeOnDestroy()

        verify { mockJob.cancel() }
        assertNull(getField<GeofenceHelper.Geofence?>("pendingPauseZone"))
    }

    @Test
    fun `onDestroy after a stop queues the status for a paired phone, since no pass sends it any more`() {
        mockkObject(StatusWorker.Companion)
        try {
            every { StatusWorker.enqueue(any()) } just Runs
            every { dbHelper.getSetting(SettingsKeys.TRACKING_ENABLED, any()) } returns "false"
            every { colotaUploads.paired() } returns false
            invokeOnDestroy()
            verify(exactly = 0) { StatusWorker.enqueue(any()) }

            every { colotaUploads.paired() } returns true
            invokeOnDestroy()
            verify(exactly = 1) { StatusWorker.enqueue(any()) }
        } finally {
            unmockkObject(StatusWorker.Companion)
        }
    }

    @Test
    fun `onDestroy while tracking is still meant to run queues no status, as the next start sends one`() {
        mockkObject(StatusWorker.Companion)
        try {
            every { StatusWorker.enqueue(any()) } just Runs
            every { dbHelper.getSetting(SettingsKeys.TRACKING_ENABLED, any()) } returns "true"
            every { colotaUploads.paired() } returns true
            invokeOnDestroy()
            verify(exactly = 0) { StatusWorker.enqueue(any()) }
        } finally {
            unmockkObject(StatusWorker.Companion)
        }
    }

    @Test
    fun `onDestroy order is monitor then location then sync then scope`() {
        val order = mutableListOf<String>()

        every { conditionMonitor.stop() } answers { order.add("conditionMonitor.stop") }
        every { locationProvider.removeLocationUpdates(any()) } answers { order.add("locationProvider.remove") }
        every { syncManager.stopPeriodicSync() } answers { order.add("syncManager.stop") }

        val callback = mockk<LocationUpdateCallback>(relaxed = true)
        setField("locationUpdateCallback", callback)

        invokeOnDestroy()

        assertEquals("conditionMonitor.stop", order[0])
        assertEquals("locationProvider.remove", order[1])
        assertEquals("syncManager.stop", order[2])
    }

    // =========================================================================
    // Destroyed instance must not keep receiving fixes
    // =========================================================================

    @Test
    fun `onDestroy removes location updates even when an earlier teardown step throws`() {
        val callback = mockk<LocationUpdateCallback>(relaxed = true)
        setField("locationUpdateCallback", callback)
        every { conditionMonitor.stop() } throws IllegalStateException("db closed during restore")

        invokeOnDestroy()

        // The scope is cancelled either way, so a skipped unregister leaves a dead instance
        // receiving fixes it can no longer save.
        verify { locationProvider.removeLocationUpdates(callback) }
        verify { syncManager.stopPeriodicSync() }
        assertNull(getField<CoroutineScope?>("serviceScope"))
    }

    @Test
    fun `onDestroy removes location updates when the providers receiver was never registered`() {
        val callback = mockk<LocationUpdateCallback>(relaxed = true)
        setField("locationUpdateCallback", callback)
        every { service.unregisterReceiver(any()) } throws IllegalArgumentException("Receiver not registered")

        invokeOnDestroy()

        verify { locationProvider.removeLocationUpdates(callback) }
    }

    @Test
    fun `location callback sheds its registration once the service scope is gone`() {
        val registered = slot<LocationUpdateCallback>()
        every { locationProvider.requestLocationUpdates(any(), any(), any(), any(), capture(registered)) } just Runs
        invokeSetupLocationUpdates()
        setField("serviceScope", null)

        registered.captured.onLocationUpdate(mockLocation())

        // A dead instance can't persist anything, so it must let go instead of holding GNSS open.
        verify { locationProvider.removeLocationUpdates(registered.captured) }
        verify(exactly = 0) {
            dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any())
        }
    }

    @Test
    fun `setupLocationUpdates drops the previous registration before replacing it`() {
        val orphan = mockk<LocationUpdateCallback>(relaxed = true)
        setField("locationUpdateCallback", orphan)

        invokeSetupLocationUpdates()

        // Without this the old callback is orphaned and nothing can unregister it again.
        verify { locationProvider.removeLocationUpdates(orphan) }
    }

    // =========================================================================
    // trackingStateLabel - heartbeat diagnostics
    // =========================================================================

    @Test
    fun `trackingStateLabel reports a zone pause instead of ACTIVE`() {
        setField("locationUpdateCallback", mockk<LocationUpdateCallback>(relaxed = true))
        setField("insidePauseZone", true)

        // ACTIVE here leaves an exported log ambiguous about whether the zone is still latched.
        assertEquals("PAUSED(zone)", invokeTrackingStateLabel())
    }

    /** A hold stops the stream, so a live callback here would pin a state that cannot occur. */
    @Test
    fun `trackingStateLabel reports the wifi hold rather than a stop`() {
        setField("locationUpdateCallback", null)
        setField("insidePauseZone", true)
        setField("isWifiPaused", true)

        assertEquals("PAUSED(wifi)", invokeTrackingStateLabel())
    }

    @Test
    fun `trackingStateLabel reports the motionless hold rather than a stop`() {
        setField("locationUpdateCallback", null)
        setField("insidePauseZone", true)
        setField("isMotionlessPaused", true)

        assertEquals("PAUSED(motionless)", invokeTrackingStateLabel())
    }

    @Test
    fun `trackingStateLabel names both holds when both are active`() {
        setField("locationUpdateCallback", null)
        setField("insidePauseZone", true)
        setField("isWifiPaused", true)
        setField("isMotionlessPaused", true)

        assertEquals("PAUSED(wifi+motionless)", invokeTrackingStateLabel())
    }

    /** With no hold to explain it, a null callback really is a stop. */
    @Test
    fun `trackingStateLabel reports a genuine stop`() {
        setField("locationUpdateCallback", null)

        assertEquals("STOPPED", invokeTrackingStateLabel())
    }

    @Test
    fun `trackingStateLabel reports ACTIVE while tracking outside every zone`() {
        setField("locationUpdateCallback", mockk<LocationUpdateCallback>(relaxed = true))

        assertEquals("ACTIVE", invokeTrackingStateLabel())
    }

    /** A restart under a hold never registers the stream, so nothing stamps lastFixAtMs and the raw
     *  subtraction prints the phone's uptime - a healthy soak read "137019s since last fix". */
    @Test
    fun `sinceLastFixLabel says the stream never started instead of printing uptime`() {
        setField("lastFixAtMs", 0L)

        assertEquals("no location stream this instance", invokeSinceLastFixLabel())
    }

    @Test
    fun `sinceLastFixLabel reports the age of a stamped fix`() {
        setField("lastFixAtMs", SystemClock.elapsedRealtime() - 30_000L)

        assertEquals("30s since last fix", invokeSinceLastFixLabel())
    }

    // =========================================================================
    // stopForegroundServiceWithReason - battery critical path
    // =========================================================================

    @Test
    fun `a stop request from a shortcut or automation does not alert`() = runServiceTest {
        service.onStartCommand(intentFor(LocationForegroundService.ACTION_STOP_REQUEST), 0, 1)
        advanceUntilIdle()

        verify { notificationHelper.buildStoppedNotification(any(), false) }
    }

    @Test
    fun `a stop request names the source it came from`() = runServiceTest {
        val intent = intentFor(LocationForegroundService.ACTION_STOP_REQUEST)
        every { intent.getStringExtra(LocationForegroundService.EXTRA_STOP_REASON) } returns "SHORTCUT"

        service.onStartCommand(intent, 0, 1)
        advanceUntilIdle()

        verify { notificationHelper.buildStoppedNotification(NotificationHelper.StopReason.SHORTCUT, false) }
    }

    @Test
    fun `a stop request with an unknown reason still stops, as a plain stop`() = runServiceTest {
        val intent = intentFor(LocationForegroundService.ACTION_STOP_REQUEST)
        every { intent.getStringExtra(LocationForegroundService.EXTRA_STOP_REASON) } returns "Stopped via shortcut"

        service.onStartCommand(intent, 0, 1)
        advanceUntilIdle()

        verify { notificationHelper.buildStoppedNotification(NotificationHelper.StopReason.OTHER, false) }
    }

    @Test
    fun `a stop the user did not ask for alerts`() {
        invokeStopWithReason(NotificationHelper.StopReason.PERMISSION, false)

        verify { notificationHelper.buildStoppedNotification(NotificationHelper.StopReason.PERMISSION, true) }
    }

    @Test
    fun `stopForBattery clears active profile event`() {
        every { profileManager.getActiveProfileName() } returns "Charging"

        invokeOnBatteryCritical()

        verify { LocationServiceModule.sendProfileSwitchEvent(null, null) }
    }

    @Test
    fun `stopForBattery sends tracking stopped event`() {
        invokeOnBatteryCritical()

        verify { LocationServiceModule.sendTrackingStoppedEvent("BATTERY") }
    }

    @Test
    fun `stopForBattery saves tracking_enabled false`() {
        invokeOnBatteryCritical()

        verify { dbHelper.saveSetting("tracking_enabled", "false") }
    }

    @Test
    fun `stopForBattery does not send profile event when no active profile`() {
        every { profileManager.getActiveProfileName() } returns null

        invokeOnBatteryCritical()

        verify(exactly = 0) { LocationServiceModule.sendProfileSwitchEvent(any(), any()) }
    }

    @Test
    fun `stopForBattery marks stopped_by_battery so charger can auto-resume`() {
        invokeOnBatteryCritical()

        verify { dbHelper.saveSetting("stopped_by_battery", "true") }
    }

    @Test
    fun `stopForBattery arms the charger recovery worker`() {
        invokeOnBatteryCritical()

        verify { BatteryRecoveryScheduler.schedule(any()) }
    }

    @Test
    fun `non-battery stop clears stopped_by_battery and does not arm recovery`() {
        invokeStopWithReason(NotificationHelper.StopReason.PERMISSION, stoppedByBattery = false)

        verify { dbHelper.saveSetting("stopped_by_battery", "false") }
        verify(exactly = 0) { BatteryRecoveryScheduler.schedule(any()) }
    }

    @Test
    fun `battery critical via monitor stops and arms recovery even while wifi paused`() {
        // GPS is off while wifi-paused, so the stop has to come from the battery monitor.
        setField("isWifiPaused", true)

        invokeOnBatteryCritical()

        verify { dbHelper.saveSetting("stopped_by_battery", "true") }
        verify { BatteryRecoveryScheduler.schedule(any()) }
    }

    // =========================================================================
    // enterPauseZone - pause flag registration
    // =========================================================================

    @Test
    fun `enterPauseZone with pauseOnWifi registers wifi callback`() {
        val wifiGeofence = geofence("Home", 52.50, 13.40, 150.0, pauseOnWifi = true)
        coEvery { service["registerWifiPause"]() } returns Unit

        invokeEnterPauseZone(wifiGeofence)

        verify { service["registerWifiPause"]() }
    }

    @Test
    fun `enterPauseZone without pauseOnWifi skips wifi callback`() {
        coEvery { service["registerWifiPause"]() } returns Unit

        invokeEnterPauseZone(homeGeofence)

        verify(exactly = 0) { service["registerWifiPause"]() }
    }

    @Test
    fun `enterPauseZone with pauseOnMotionless starts motion detector`() {
        val motionlessGeofence = geofence("Home", 52.50, 13.40, 150.0, pauseOnMotionless = true)
        val detector = mockk<MotionStateDetector>(relaxed = true)
        setField("motionDetector", detector)

        invokeEnterPauseZone(motionlessGeofence)

        verify { detector.start(any()) }
    }

    @Test
    fun `enterPauseZone without pauseOnMotionless does not start motion detector`() {
        val detector = mockk<MotionStateDetector>(relaxed = true)
        setField("motionDetector", detector)
        every { profileManager.isStationary } returns false

        invokeEnterPauseZone(homeGeofence)

        verify(exactly = 0) { detector.start(any()) }
    }

    // =========================================================================
    // exitPauseZone - pause state cleanup
    // =========================================================================

    @Test
    fun `exitPauseZone saves pause_zone_motionless_active false`() {
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", homeGeofence)

        invokeExitPauseZone()

        verify { dbHelper.saveSetting("pause_zone_motionless_active", "false") }
    }

    @Test
    fun `exitPauseZone with isWifiPaused resumes GPS`() {
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", homeGeofence)
        setField("isWifiPaused", true)

        invokeExitPauseZone()

        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `exitPauseZone with isMotionlessPaused resumes GPS`() {
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", homeGeofence)
        setField("isMotionlessPaused", true)

        invokeExitPauseZone()

        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `exitPauseZone without pause holds does not resume GPS`() {
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", homeGeofence)
        setField("isWifiPaused", false)
        setField("isMotionlessPaused", false)

        invokeExitPauseZone()

        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    // =========================================================================
    // onMotionStateChange - STATIONARY (motionless pause entry)
    // =========================================================================

    @Test
    fun `onMotionStateChange STATIONARY pauses GPS when in pauseOnMotionless zone`() = runServiceTest {
        val motionlessGeofence = geofence("Home", 52.50, 13.40, 150.0, pauseOnMotionless = true)
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", motionlessGeofence)
        setField("isMotionlessPaused", false)

        invokeOnMotionStateChange(MotionState.STATIONARY)

        assertTrue(getField<Boolean>("isMotionlessPaused"))
        verify { dbHelper.saveSetting("pause_zone_motionless_active", "true") }
        verify { LocationServiceModule.sendPauseZoneEvent(true, "Home", "motionless") }
    }

    @Test
    fun `onMotionStateChange STATIONARY ignored when zone has no motionless setting`() = runServiceTest {
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", homeGeofence) // pauseOnMotionless=false

        invokeOnMotionStateChange(MotionState.STATIONARY)

        assertFalse(getField<Boolean>("isMotionlessPaused"))
        verify(exactly = 0) { dbHelper.saveSetting("pause_zone_motionless_active", "true") }
    }

    @Test
    fun `onMotionStateChange STATIONARY ignored when already motionless paused`() = runServiceTest {
        val motionlessGeofence = geofence("Home", 52.50, 13.40, 150.0, pauseOnMotionless = true)
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", motionlessGeofence)
        setField("isMotionlessPaused", true)

        invokeOnMotionStateChange(MotionState.STATIONARY)

        verify(exactly = 0) { dbHelper.saveSetting("pause_zone_motionless_active", "true") }
    }

    @Test
    fun `onMotionStateChange STATIONARY ignored when not inside any pause zone`() = runServiceTest {
        setField("insidePauseZone", false)
        setField("currentZoneGeofence", null)

        invokeOnMotionStateChange(MotionState.STATIONARY)

        assertFalse(getField<Boolean>("isMotionlessPaused"))
    }

    // =========================================================================
    // onMotionStateChange - MOVING (motionless pause exit + profile notify)
    // =========================================================================

    @Test
    fun `onMotionStateChange MOVING clears motionless pause and resumes GPS`() = runServiceTest {
        val motionlessGeofence = geofence("Home", 52.50, 13.40, 150.0, pauseOnMotionless = true)
        val detector = mockk<MotionStateDetector>(relaxed = true)
        setField("motionDetector", detector)
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", motionlessGeofence)
        setField("isMotionlessPaused", true)

        invokeOnMotionStateChange(MotionState.MOVING)

        assertFalse(getField<Boolean>("isMotionlessPaused"))
        verify { dbHelper.saveSetting("pause_zone_motionless_active", "false") }
        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `onMotionStateChange MOVING does not resume GPS when wifi hold still active`() = runServiceTest {
        val bothGeofence = geofence("Home", 52.50, 13.40, 150.0, pauseOnWifi = true, pauseOnMotionless = true)
        val detector = mockk<MotionStateDetector>(relaxed = true)
        setField("motionDetector", detector)
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", bothGeofence)
        setField("isMotionlessPaused", true)
        setField("isWifiPaused", true)

        invokeOnMotionStateChange(MotionState.MOVING)

        assertFalse(getField<Boolean>("isMotionlessPaused"))
        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `onMotionStateChange MOVING notifies profile manager`() = runServiceTest {
        val detector = mockk<MotionStateDetector>(relaxed = true)
        setField("motionDetector", detector)
        setField("isMotionlessPaused", false)

        invokeOnMotionStateChange(MotionState.MOVING)

        verify { profileManager.onMotionDetected() }
    }

    // =========================================================================
    // ensureMotionDetectorRunning - lifecycle
    // =========================================================================

    @Test
    fun `ensureMotionDetectorRunning starts detector when in pauseOnMotionless zone`() {
        val detector = mockk<MotionStateDetector>(relaxed = true)
        setField("motionDetector", detector)
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", geofence("Home", 52.50, 13.40, 150.0, pauseOnMotionless = true))
        every { profileManager.isStationary } returns false

        invokeEnsureMotionDetectorRunning()

        verify { detector.start(any()) }
    }

    @Test
    fun `ensureMotionDetectorRunning starts detector when profile is stationary`() {
        val detector = mockk<MotionStateDetector>(relaxed = true)
        setField("motionDetector", detector)
        setField("insidePauseZone", false)
        every { profileManager.isStationary } returns true

        invokeEnsureMotionDetectorRunning()

        verify { detector.start(any()) }
    }

    @Test
    fun `ensureMotionDetectorRunning stops detector when neither condition holds`() {
        val detector = mockk<MotionStateDetector>(relaxed = true)
        setField("motionDetector", detector)
        setField("insidePauseZone", false)
        setField("currentZoneGeofence", null)
        every { profileManager.isStationary } returns false

        invokeEnsureMotionDetectorRunning()

        verify { detector.stop() }
    }

    @Test
    fun `handleStationaryChanged true resyncs detector baseline`() {
        val detector = mockk<RawSensorMotionDetector>(relaxed = true)
        setField("motionDetector", detector)
        every { profileManager.isStationary } returns true

        invokeHandleStationaryChanged(true)

        verify { detector.resyncStationaryBaseline() }
    }

    @Test
    fun `handleStationaryChanged false does not resync`() {
        val detector = mockk<RawSensorMotionDetector>(relaxed = true)
        setField("motionDetector", detector)
        every { profileManager.isStationary } returns false

        invokeHandleStationaryChanged(false)

        verify(exactly = 0) { detector.resyncStationaryBaseline() }
    }

    // =========================================================================
    // maybeResumeGps - dual hold logic
    // =========================================================================

    @Test
    fun `maybeResumeGps resumes GPS when no holds active`() = runServiceTest {
        setField("currentZoneGeofence", geofence("Home", 52.50, 13.40, 150.0, pauseOnWifi = true, pauseOnMotionless = true))
        setField("isWifiPaused", false)
        setField("isMotionlessPaused", false)

        invokeMaybeResumeGps()

        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `maybeResumeGps blocked when wifi hold active`() = testScope.runTest {
        setField("currentZoneGeofence", geofence("Home", 52.50, 13.40, 150.0, pauseOnWifi = true))
        setField("isWifiPaused", true)
        setField("isMotionlessPaused", false)

        invokeMaybeResumeGps()

        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `maybeResumeGps blocked when motionless hold active`() = testScope.runTest {
        setField("currentZoneGeofence", geofence("Home", 52.50, 13.40, 150.0, pauseOnMotionless = true))
        setField("isWifiPaused", false)
        setField("isMotionlessPaused", true)

        invokeMaybeResumeGps()

        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `maybeResumeGps resumes when currentZoneGeofence is null`() = runServiceTest {
        setField("currentZoneGeofence", null)

        invokeMaybeResumeGps()

        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    // =========================================================================
    // applyZoneSettingsIfChanged
    // =========================================================================

    @Test
    fun `applyZoneSettingsIfChanged enables wifi callback when pauseOnWifi toggled on`() {
        setField("currentZoneGeofence", homeGeofence) // pauseOnWifi=false
        coEvery { service["registerWifiPause"]() } returns Unit
        val updatedGeofence = geofence("Home", 52.50, 13.40, 150.0, pauseOnWifi = true)

        invokeApplyZoneSettingsIfChanged(updatedGeofence)

        verify { service["registerWifiPause"]() }
    }

    @Test
    fun `applyZoneSettingsIfChanged disables wifi hold and resumes GPS`() {
        val wifiGeofence = geofence("Home", 52.50, 13.40, 150.0, pauseOnWifi = true)
        setField("currentZoneGeofence", wifiGeofence)
        setField("isWifiPaused", true)

        invokeApplyZoneSettingsIfChanged(homeGeofence) // pauseOnWifi=false

        assertFalse(getField<Boolean>("isWifiPaused"))
        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `applyZoneSettingsIfChanged disables motionless hold and resumes GPS`() {
        val motionlessGeofence = geofence("Home", 52.50, 13.40, 150.0, pauseOnMotionless = true)
        val detector = mockk<MotionStateDetector>(relaxed = true)
        setField("motionDetector", detector)
        setField("currentZoneGeofence", motionlessGeofence)
        setField("isMotionlessPaused", true)

        invokeApplyZoneSettingsIfChanged(homeGeofence) // pauseOnMotionless=false

        assertFalse(getField<Boolean>("isMotionlessPaused"))
        verify { dbHelper.saveSetting("pause_zone_motionless_active", "false") }
        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `applyZoneSettingsIfChanged resumes GPS that no hold explains`() {
        // A restore that dropped a stale motionless hold leaves the flag already false, so there
        // is no transition to resume on and a lightweight action never runs handleStart
        val detector = mockk<MotionStateDetector>(relaxed = true)
        setField("motionDetector", detector)
        setField("currentZoneGeofence", homeGeofence)
        setField("isMotionlessPaused", false)
        setField("locationUpdateCallback", null)

        invokeApplyZoneSettingsIfChanged(homeGeofence)

        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `applyZoneSettingsIfChanged leaves a held stream stopped`() {
        // The state check must not defeat the holds: a motionless hold means GPS is off on purpose
        val motionlessGeofence = geofence("Home", 52.50, 13.40, 150.0, pauseOnMotionless = true)
        setField("motionDetector", mockk<MotionStateDetector>(relaxed = true))
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", motionlessGeofence)
        setField("isMotionlessPaused", true)
        setField("locationUpdateCallback", null)

        invokeApplyZoneSettingsIfChanged(motionlessGeofence)

        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `applyZoneSettingsIfChanged starts motion detector when pauseOnMotionless toggled on`() {
        val detector = mockk<MotionStateDetector>(relaxed = true)
        setField("motionDetector", detector)
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", homeGeofence) // pauseOnMotionless=false
        every { profileManager.isStationary } returns false
        val updatedGeofence = geofence("Home", 52.50, 13.40, 150.0, pauseOnMotionless = true)

        invokeApplyZoneSettingsIfChanged(updatedGeofence)

        verify { detector.start(any()) }
    }

    // =========================================================================
    // Helpers - invoke private methods via reflection
    // =========================================================================

    private fun invokeHandleLocationUpdate(location: Location) {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "handleLocationUpdate", Location::class.java
        )
        method.isAccessible = true
        method.invoke(service, location)
    }

    private fun invokeStopWithReason(
        reason: NotificationHelper.StopReason,
        stoppedByBattery: Boolean,
        unexpected: Boolean = true
    ) {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "stopForegroundServiceWithReason",
            NotificationHelper.StopReason::class.java,
            Boolean::class.javaPrimitiveType,
            Boolean::class.javaPrimitiveType
        )
        method.isAccessible = true
        method.invoke(service, reason, stoppedByBattery, unexpected)
    }

    private fun invokeOnBatteryCritical() {
        val method = LocationForegroundService::class.java.getDeclaredMethod("onBatteryCritical")
        method.isAccessible = true
        method.invoke(service)
    }

    private fun invokeEnterPauseZone(geofence: GeofenceHelper.Geofence) {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "enterPauseZone", GeofenceHelper.Geofence::class.java
        )
        method.isAccessible = true
        method.invoke(service, geofence)
    }

    private fun invokeExitPauseZone() {
        val method = LocationForegroundService::class.java.getDeclaredMethod("exitPauseZone")
        method.isAccessible = true
        method.invoke(service)
    }

    private fun invokePushConfigToSyncManager() {
        val method = LocationForegroundService::class.java.getDeclaredMethod("pushConfigToSyncManager")
        method.isAccessible = true
        method.invoke(service)
    }

    private fun invokeRecheckZoneWithLocation(location: Location) {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "recheckZoneWithLocation", Location::class.java
        )
        method.isAccessible = true
        method.invoke(service, location)
    }

    private fun invokeApplyProfileConfig(
        interval: Long, distance: Float, syncInterval: Int, conditionType: String = "", accuracyThreshold: Float? = null
    ) {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "applyProfileConfig", Long::class.java, Float::class.java, Int::class.java, String::class.java,
            Float::class.javaObjectType
        )
        method.isAccessible = true
        method.invoke(service, interval, distance, syncInterval, conditionType, accuracyThreshold)
    }

    private fun invokeStationaryHeartbeatFired() {
        val method = LocationForegroundService::class.java.getDeclaredMethod("handleStationaryHeartbeatFired")
        method.isAccessible = true
        method.invoke(service)
    }

    private fun invokeTrackingStateLabel(): String {
        val method = LocationForegroundService::class.java.getDeclaredMethod("trackingStateLabel")
        method.isAccessible = true
        return method.invoke(service) as String
    }

    private fun invokeSinceLastFixLabel(): String {
        val method = LocationForegroundService::class.java.getDeclaredMethod("sinceLastFixLabel")
        method.isAccessible = true
        return method.invoke(service) as String
    }

    private fun invokeOnDestroy() {
        val method = LocationForegroundService::class.java.getDeclaredMethod("onDestroy")
        method.isAccessible = true
        method.invoke(service)
    }

    private fun invokeHandleZoneRecheckAction() {
        val method = LocationForegroundService::class.java
            .getDeclaredMethod("handleZoneRecheckAction")
        method.isAccessible = true
        method.invoke(service)
    }

    private fun invokeStartTrackingHeartbeatLogger() {
        val method = LocationForegroundService::class.java.getDeclaredMethod("startTrackingHeartbeatLogger")
        method.isAccessible = true
        method.invoke(service)
    }

    private fun invokeStopLocationUpdates() {
        val method = LocationForegroundService::class.java.getDeclaredMethod("stopLocationUpdates")
        method.isAccessible = true
        method.invoke(service)
    }

    private fun invokeDeniedStartCause(e: Exception): String {
        val method = LocationForegroundService::class.java
            .getDeclaredMethod("deniedStartCause", Exception::class.java)
        method.isAccessible = true
        return method.invoke(service, e) as String
    }

    private fun invokeRecoverStalledStream() {
        val method = LocationForegroundService::class.java.getDeclaredMethod("recoverStalledStream")
        method.isAccessible = true
        method.invoke(service)
    }

    private fun invokeRunPauseWatchdogTick() {
        val method = LocationForegroundService::class.java
            .getDeclaredMethod("runPauseWatchdogTick")
        method.isAccessible = true
        method.invoke(service)
    }

    private fun invokeRestoreMotionlessHold(geofence: GeofenceHelper.Geofence?, savedActive: Boolean) {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "restoreMotionlessHold", GeofenceHelper.Geofence::class.java, Boolean::class.java
        )
        method.isAccessible = true
        method.invoke(service, geofence, savedActive)
    }

    private fun invokeSetupLocationUpdates(skipEntryDelay: Boolean = false) {
        val method = LocationForegroundService::class.java
            .getDeclaredMethod("setupLocationUpdates", Boolean::class.javaPrimitiveType)
        method.isAccessible = true
        method.invoke(service, skipEntryDelay)
    }

    private fun invokeHandleRecheckProfiles() {
        val method = LocationForegroundService::class.java
            .getDeclaredMethod("handleRecheckProfiles")
        method.isAccessible = true
        method.invoke(service)
    }

    private fun invokeSaveAnchorPoint(geofence: GeofenceHelper.Geofence) {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "saveAnchorPoint", GeofenceHelper.Geofence::class.java, Location::class.java
        )
        method.isAccessible = true
        method.invoke(service, geofence, null)
    }

    // =========================================================================
    // Entry delay calculation
    // =========================================================================

    @Test
    fun `entry delay uses 3_5x tracking interval`() = testScope.runTest {
        every { profileManager.defaultInterval } returns 10000L

        invokeStartEntryDelay(homeGeofence)

        // At 3.5x 10000ms = 35000ms, zone should not be entered yet
        advanceTimeBy(34999L)
        assertFalse(getField("insidePauseZone"))

        // At 35001ms, zone should be entered
        advanceTimeBy(2L)
        assertTrue(getField("insidePauseZone"))
    }

    @Test
    fun `entry delay ignores the active profile interval`() = testScope.runTest {
        // A profile interval is a battery override, not an arrival cadence: an hourly profile
        // must not hold GPS on for 3.5 hours before the zone pauses.
        every { profileManager.defaultInterval } returns 10000L
        setField("config", ServiceConfig(
            endpoint = "https://example.com",
            interval = 3600000L,
            filterInaccurateLocations = false
        ))

        invokeStartEntryDelay(homeGeofence)

        advanceTimeBy(35001L)
        assertTrue(getField("insidePauseZone"))
    }

    // =========================================================================
    // WiFi pause restore on service restart
    // =========================================================================

    @Test
    fun `setupLocationUpdates skips GPS when isWifiPaused is true`() {
        setField("isWifiPaused", true)

        invokeSetupLocationUpdates()

        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `setupLocationUpdates starts GPS when inside zone but neither wifi nor motionless paused`() {
        setField("insidePauseZone", true)
        setField("isWifiPaused", false)
        setField("isMotionlessPaused", false)

        invokeSetupLocationUpdates()

        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    // =========================================================================
    // Motionless pause restore on service restart
    // =========================================================================

    @Test
    fun `restore keeps the motionless hold while the zone still pauses on motionless`() {
        setField("currentZoneName", "Home")

        invokeRestoreMotionlessHold(geofence("Home", pauseOnMotionless = true), savedActive = true)

        assertTrue(getField("isMotionlessPaused"))
        verify(exactly = 0) { dbHelper.saveSetting(SettingsKeys.PAUSE_ZONE_MOTIONLESS_ACTIVE, "false") }
    }

    @Test
    fun `restore drops a motionless hold whose geofence is gone`() {
        // Only the motion detector clears this hold and it is never started for a zone that no longer
        // exists, so keeping the flag would leave GPS off for good - surviving restarts and force-stops.
        setField("currentZoneName", "Home")

        invokeRestoreMotionlessHold(null, savedActive = true)

        assertFalse(getField("isMotionlessPaused"))
        verify { dbHelper.saveSetting(SettingsKeys.PAUSE_ZONE_MOTIONLESS_ACTIVE, "false") }
    }

    @Test
    fun `restore drops a motionless hold when the zone no longer pauses on motionless`() {
        setField("currentZoneName", "Home")

        invokeRestoreMotionlessHold(geofence("Home", pauseOnMotionless = false), savedActive = true)

        assertFalse(getField("isMotionlessPaused"))
        verify { dbHelper.saveSetting(SettingsKeys.PAUSE_ZONE_MOTIONLESS_ACTIVE, "false") }
    }

    @Test
    fun `motion after a restart under a motionless hold turns GPS back on`() = runServiceTest {
        val sensorManager = mockk<SensorManager>(relaxed = true)
        val sigMotion = slot<TriggerEventListener>()
        every { sensorManager.getDefaultSensor(any()) } returns mockk()
        every { sensorManager.requestTriggerSensor(capture(sigMotion), any()) } returns true
        val sensorContext = mockk<Context> { every { getSystemService(Context.SENSOR_SERVICE) } returns sensorManager }
        mockkConstructor(Handler::class, HandlerThread::class)
        every { anyConstructed<Handler>().post(any()) } answers { firstArg<Runnable>().run(); true }
        every { anyConstructed<HandlerThread>().start() } just Runs
        every { anyConstructed<HandlerThread>().looper } returns mockk(relaxed = true)
        try {
            makeCold()
            setField("motionDetector", RawSensorMotionDetector(sensorContext))
            every { dbHelper.getAllSettings() } returns mapOf(
                SettingsKeys.TRACKING_ENABLED to "true",
                SettingsKeys.PAUSE_ZONE_NAME to "Home",
                SettingsKeys.PAUSE_ZONE_MOTIONLESS_ACTIVE to "true"
            )
            every { geofenceHelper.getGeofenceByName("Home") } returns geofence("Home", pauseOnMotionless = true)

            service.onStartCommand(intentFor(null), 0, 1)
            advanceUntilIdle()
            verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }

            sigMotion.captured.onTrigger(mockk(relaxed = true))
            advanceUntilIdle()

            assertFalse(getField("isMotionlessPaused"))
            verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
        } finally {
            unmockkConstructor(Handler::class, HandlerThread::class)
        }
    }

    @Test
    fun `a restart in a motionless zone without a hold leaves the detector to find stillness`() = runServiceTest {
        // Starting from still would hide the change to still that engages the hold
        makeCold()
        val detector = mockk<RawSensorMotionDetector>(relaxed = true)
        setField("motionDetector", detector)
        every { dbHelper.getAllSettings() } returns mapOf(
            SettingsKeys.TRACKING_ENABLED to "true",
            SettingsKeys.PAUSE_ZONE_NAME to "Home"
        )
        every { geofenceHelper.getGeofenceByName("Home") } returns geofence("Home", pauseOnMotionless = true)

        service.onStartCommand(intentFor(null), 0, 1)
        advanceUntilIdle()

        verify { detector.start(any()) }
        verify(exactly = 0) { detector.resyncStationaryBaseline() }
    }

    @Test
    fun `a restart restores the zone by its id, not by a name two zones share`() = runServiceTest {
        makeCold()
        val second = geofence("Home", pauseOnMotionless = true, id = 2)
        every { dbHelper.getAllSettings() } returns mapOf(
            SettingsKeys.TRACKING_ENABLED to "true",
            SettingsKeys.PAUSE_ZONE_ID to "2",
            SettingsKeys.PAUSE_ZONE_NAME to "Home"
        )
        every { geofenceHelper.getGeofenceByName("Home") } returns geofence("Home", id = 1)
        every { geofenceHelper.getGeofenceById(2) } returns second

        service.onStartCommand(intentFor(null), 0, 1)
        advanceUntilIdle()

        assertEquals(second, getField<GeofenceHelper.Geofence?>("currentZoneGeofence"))
        verify(exactly = 0) { dbHelper.saveSetting(SettingsKeys.PAUSE_ZONE_ID, any()) }
    }

    @Test
    fun `a restart passes on a name changed while the service was down`() = runServiceTest {
        makeCold()
        every { dbHelper.getAllSettings() } returns mapOf(
            SettingsKeys.TRACKING_ENABLED to "true",
            SettingsKeys.PAUSE_ZONE_ID to "2",
            SettingsKeys.PAUSE_ZONE_NAME to "Home"
        )
        every { geofenceHelper.getGeofenceById(2) } returns geofence("Flat", id = 2)

        service.onStartCommand(intentFor(null), 0, 1)
        advanceUntilIdle()

        verify { dbHelper.saveSetting(SettingsKeys.PAUSE_ZONE_NAME, "Flat") }
    }

    @Test
    fun `a restart finds a zone saved without an id by its name and saves the id`() = runServiceTest {
        makeCold()
        val home = geofence("Home", id = 7)
        every { dbHelper.getAllSettings() } returns mapOf(
            SettingsKeys.TRACKING_ENABLED to "true",
            SettingsKeys.PAUSE_ZONE_NAME to "Home"
        )
        every { geofenceHelper.getGeofenceByName("Home") } returns home

        service.onStartCommand(intentFor(null), 0, 1)
        advanceUntilIdle()

        assertEquals(home, getField<GeofenceHelper.Geofence?>("currentZoneGeofence"))
        verify { dbHelper.saveSetting(SettingsKeys.PAUSE_ZONE_ID, "7") }
    }

    @Test
    fun `GPS starts again after a stale motionless hold is dropped`() = runServiceTest {
        setField("currentZoneName", "Home")
        setField("insidePauseZone", true)
        setField("isMotionlessPaused", true)

        invokeRestoreMotionlessHold(null, savedActive = true)
        invokeSetupLocationUpdates()

        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    // =========================================================================
    // WiFi pause event reason
    // =========================================================================

    @Test
    fun `enterPauseZone with both WiFi and motionless registers both`() {
        val dualGeofence = geofence("Home", 52.50, 13.40, 150.0, pauseOnWifi = true, pauseOnMotionless = true)
        val detector = mockk<MotionStateDetector>(relaxed = true)
        setField("motionDetector", detector)
        coEvery { service["registerWifiPause"]() } returns Unit

        invokeEnterPauseZone(dualGeofence)

        verify { service["registerWifiPause"]() }
        verify { detector.start(any()) }
    }

    @Test
    fun `exitPauseZone clears both WiFi and motionless state`() {
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", geofence("Home", 52.50, 13.40, 150.0, pauseOnWifi = true, pauseOnMotionless = true))
        setField("isWifiPaused", true)
        setField("isMotionlessPaused", true)

        invokeExitPauseZone()

        assertFalse(getField<Boolean>("isWifiPaused"))
        assertFalse(getField<Boolean>("isMotionlessPaused"))
        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    // =========================================================================
    // maybeResumeGps - both holds active
    // =========================================================================

    @Test
    fun `maybeResumeGps blocked when both wifi and motionless holds active`() = testScope.runTest {
        setField("currentZoneGeofence", geofence("Home", 52.50, 13.40, 150.0, pauseOnWifi = true, pauseOnMotionless = true))
        setField("isWifiPaused", true)
        setField("isMotionlessPaused", true)

        invokeMaybeResumeGps()

        verify(exactly = 0) { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    // =========================================================================
    // enterPauseZone - flush respects sync condition
    // =========================================================================

    @Test
    fun `enterPauseZone flushes queue when sync is allowed`() = testScope.runTest {
        every { syncManager.isSyncAllowed() } returns true
        val location = mockLocation()
        setField("lastKnownLocation", location)

        invokeEnterPauseZone(homeGeofence)

        coVerify { syncManager.manualFlush(userAsked = false) }
    }

    @Test
    fun `enterPauseZone skips flush when sync condition not met`() = testScope.runTest {
        every { syncManager.isSyncAllowed() } returns false
        val location = mockLocation()
        setField("lastKnownLocation", location)

        invokeEnterPauseZone(homeGeofence)

        coVerify(exactly = 0) { syncManager.manualFlush(any()) }
    }

    // =========================================================================
    // recordHeartbeatLocation - recording is independent of sending (#524)
    // =========================================================================

    @Test
    fun `recordHeartbeatLocation records the point even when the sync condition is not met`() = testScope.runTest {
        // The stay must survive offline mode and a disallowed connection. Whether it also goes
        // out is SyncManager's call, which still honours the SSID condition (fdw's fix).
        every { syncManager.isSyncAllowed() } returns false
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        setField("currentZoneGeofence", homeGeofence)

        invokeRecordHeartbeatLocation()

        verify { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        coVerify { syncManager.queueAndSend(1L, any(), true) }
    }

    @Test
    fun `recordHeartbeatLocation never sends around SyncManager`() = testScope.runTest {
        // Going straight to networkManager would bypass the sync condition entirely
        every { syncManager.isSyncAllowed() } returns true
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        setField("currentZoneGeofence", homeGeofence)

        invokeRecordHeartbeatLocation()

        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
        verify { AppLogger.i("LocationService", "Heartbeat recorded for zone 'Home'") }
    }

    @Test
    fun `recordHeartbeatLocation asks to send past the sync interval`() = testScope.runTest {
        // Queued like an ordinary fix, the stay arrives a full sync interval late
        every { syncManager.isSyncAllowed() } returns true
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        setField("currentZoneGeofence", homeGeofence)

        invokeRecordHeartbeatLocation()

        coVerify { syncManager.queueAndSend(1L, any(), true) }
    }

    @Test
    fun `recordHeartbeatLocation skips when no current zone`() = testScope.runTest {
        setField("currentZoneGeofence", null)

        invokeRecordHeartbeatLocation()

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        coVerify(exactly = 0) { syncManager.queueAndSend(any(), any()) }
    }

    @Test
    fun `a heartbeat names its zone although no fix reached the report during the hold`() = testScope.runTest {
        setField("config", ServiceConfig(endpoint = "https://example.com", sendInRegions = true))
        every { geofenceHelper.getEnabledRegions() } returns listOf(homeRegion)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        setField("currentZoneGeofence", homeGeofence)

        invokeRecordHeartbeatLocation()

        verify { PayloadBuilder.buildLocationPayload(any(), any(), any(), any(), any(), any(), any(), listOf("Home")) }
    }

    @Test
    fun `a heartbeat sends no geofences while the switch is off`() = testScope.runTest {
        every { geofenceHelper.getEnabledRegions() } returns listOf(homeRegion)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        setField("currentZoneGeofence", homeGeofence)

        invokeRecordHeartbeatLocation()

        verify { PayloadBuilder.buildLocationPayload(any(), any(), any(), any(), any(), any(), any(), emptyList()) }
    }

    @Test
    fun `the departure anchor names the zone it leaves`() = testScope.runTest {
        setField("config", ServiceConfig(endpoint = "https://example.com", sendInRegions = true))
        every { geofenceHelper.getEnabledRegions() } returns listOf(homeRegion)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)

        invokeExitPauseZone()

        verify { PayloadBuilder.buildLocationPayload(any(), any(), any(), any(), any(), any(), any(), listOf("Home")) }
    }

    @Test
    fun `the departure anchor sends no geofences while the switch is off`() = testScope.runTest {
        every { geofenceHelper.getEnabledRegions() } returns listOf(homeRegion)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", homeGeofence)

        invokeExitPauseZone()

        verify { PayloadBuilder.buildLocationPayload(any(), any(), any(), any(), any(), any(), any(), emptyList()) }
    }

    @Test
    fun `recordHeartbeatLocation must not overwrite lastKnownLocation`() = testScope.runTest {
        val realPreviousFix = mockLocation(lat = 52.50, lon = 13.40,
            time = System.currentTimeMillis() - 60_000)
        setField("currentZoneGeofence", homeGeofence)
        setField("lastKnownLocation", realPreviousFix)
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(),
            any(), any(), any()) } returns 1L

        invokeRecordHeartbeatLocation()

        assertSame(realPreviousFix, getField<Location?>("lastKnownLocation"))
    }

    @Test
    fun `startHeartbeat records at once on zone entry`() = runServiceTest {
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        setField("currentZoneGeofence", homeGeofence)

        invokeStartHeartbeat(15, firstDelayMs = 0L)
        advanceTimeBy(1_000)

        verify(exactly = 1) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        verify { GeofenceHeartbeatScheduler.schedule(any(), 15 * 60_000L) }
    }

    @Test
    fun `restore resumes the running interval instead of restarting it`() {
        // A device that respawns the service more often than the interval would otherwise never
        // reach a heartbeat at all, which is worse than the duplicate this replaced
        every { dbHelper.getSetting(SettingsKeys.HEARTBEAT_LAST_AT) } returns
            (System.currentTimeMillis() - 10 * 60_000L).toString()

        val remaining = invokeRemainingHeartbeatDelay(15)

        assertTrue("Expected about 5 min left, got ${remaining}ms", remaining in 4 * 60_000L..5 * 60_000L)
    }

    @Test
    fun `restore records at once when no heartbeat was ever taken`() {
        // Self-correcting: recording establishes the timestamp the next restart reads
        every { dbHelper.getSetting(SettingsKeys.HEARTBEAT_LAST_AT) } returns null

        assertEquals(0L, invokeRemainingHeartbeatDelay(15))
    }

    @Test
    fun `restore records at once when the interval already elapsed`() {
        every { dbHelper.getSetting(SettingsKeys.HEARTBEAT_LAST_AT) } returns
            (System.currentTimeMillis() - 60 * 60_000L).toString()

        assertEquals(0L, invokeRemainingHeartbeatDelay(15))
    }

    @Test
    fun `entering a zone with the heartbeat on records a point at once`() = runServiceTest {
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L

        invokeEnterPauseZone(geofence("Home", heartbeatEnabled = true))
        advanceTimeBy(1_000)

        verify(exactly = 1) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        verify { GeofenceHeartbeatScheduler.schedule(any(), 15 * 60_000L) }
    }

    @Test
    fun `switching the heartbeat on from the editor records a point at once`() = runServiceTest {
        // The editor promises changes take effect immediately, and the interval is unchanged here,
        // so nothing else in applyZoneSettingsIfChanged marks this as new
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        setField("currentZoneGeofence", geofence("Home", heartbeatEnabled = false))

        invokeApplyZoneSettingsIfChanged(geofence("Home", heartbeatEnabled = true))
        advanceTimeBy(1_000)

        verify(exactly = 1) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `re-applying an unchanged zone does not record another point`() = runServiceTest {
        // RECHECK fires on unrelated edits too; each one must not stack a duplicate on an
        // interval that is already running
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        every { dbHelper.getSetting(SettingsKeys.HEARTBEAT_LAST_AT) } returns
            (System.currentTimeMillis() - 60_000L).toString()
        setField("currentZoneGeofence", geofence("Home", heartbeatEnabled = true))

        invokeApplyZoneSettingsIfChanged(geofence("Home", heartbeatEnabled = true))
        advanceTimeBy(1_000)

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `restoring arms for the time left on the interval, not a fresh one`() = runServiceTest {
        // Restarting the clock would starve a device that respawns more often than the interval
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        setField("currentZoneGeofence", homeGeofence)

        invokeStartHeartbeat(15, firstDelayMs = 5 * 60_000L)
        advanceTimeBy(1_000)

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        verify { GeofenceHeartbeatScheduler.schedule(any(), 5 * 60_000L) }
    }

    @Test
    fun `a fired heartbeat re-registers a location stream the cold start never made`() = runServiceTest {
        // Zone exit is only ever seen on the stream, so without this the alarm keeps recording at a
        // zone the user already left
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        every { dbHelper.getSetting(SettingsKeys.HEARTBEAT_LAST_AT) } returns
            (System.currentTimeMillis() - 20 * 60_000L).toString()
        setField("insidePauseZone", true)
        setField("currentZoneName", "Home")
        setField("currentZoneGeofence", geofence("Home", heartbeatEnabled = true))
        setField("locationUpdateCallback", null)

        invokeGeofenceHeartbeatFired()

        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `a fired heartbeat records and re-arms for the next interval`() = runServiceTest {
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        every { dbHelper.getSetting(SettingsKeys.HEARTBEAT_LAST_AT) } returns
            (System.currentTimeMillis() - 20 * 60_000L).toString()
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", geofence("Home", heartbeatEnabled = true))

        invokeGeofenceHeartbeatFired()
        advanceTimeBy(1_000)

        verify(exactly = 1) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        verify { GeofenceHeartbeatScheduler.schedule(any(), 15 * 60_000L) }
    }

    @Test
    fun `a fired heartbeat does not duplicate the point a restore just recorded`() = runServiceTest {
        // A cold service restores the zone and records in onStartCommand before this action runs
        every { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 1L
        every { dbHelper.getSetting(SettingsKeys.HEARTBEAT_LAST_AT) } returns
            System.currentTimeMillis().toString()
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", geofence("Home", heartbeatEnabled = true))

        invokeGeofenceHeartbeatFired()
        advanceTimeBy(1_000)

        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
        verify { GeofenceHeartbeatScheduler.schedule(any(), match { it > 14 * 60_000L }) }
    }

    @Test
    fun `cancelling clears an alarm a previous process left pending`() = runServiceTest {
        // A fresh instance reads as unarmed, but the alarm outlives the process that set it
        setField("heartbeatArmed", false)

        invokeCancelHeartbeat()

        verify { GeofenceHeartbeatScheduler.cancel(any()) }
    }

    @Test
    fun `a stale heartbeat stops a service the user already stopped`() = runServiceTest {
        setField("heartbeatArmed", true)
        setField("insidePauseZone", false)
        setField("currentZoneGeofence", null)

        invokeGeofenceHeartbeatFired(shouldBeTracking = false)

        verify { GeofenceHeartbeatScheduler.cancel(any()) }
        // startForeground already ran, so without this a dead service keeps its notification
        verify { service.stopSelf() }
    }

    @Test
    fun `a bail-out repairs the stream when no hold explains its absence`() = runServiceTest {
        // A latched zone with no geofence and no stream would otherwise never recover
        setField("heartbeatArmed", true)
        setField("insidePauseZone", true)
        setField("currentZoneGeofence", null)
        setField("locationUpdateCallback", null)

        invokeGeofenceHeartbeatFired(shouldBeTracking = true)

        verify(exactly = 0) { service.stopSelf() }
        verify { locationProvider.requestLocationUpdates(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `an old zone's heartbeat never stops a service the user still wants`() = runServiceTest {
        // A wifi hold makes a healthy paused service look streamless
        setField("heartbeatArmed", true)
        setField("insidePauseZone", true)
        setField("isWifiPaused", true)
        setField("currentZoneGeofence", geofence("Neighbourhood", heartbeatEnabled = false))

        invokeGeofenceHeartbeatFired(shouldBeTracking = true)

        verify { GeofenceHeartbeatScheduler.cancel(any()) }
        verify(exactly = 0) { service.stopSelf() }
        verify(exactly = 0) { dbHelper.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }


    // =========================================================================
    // Reflection helpers
    // =========================================================================

    private fun invokeStartEntryDelay(geofence: GeofenceHelper.Geofence) {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "startEntryDelay", GeofenceHelper.Geofence::class.java
        )
        method.isAccessible = true
        method.invoke(service, geofence)
    }

    private fun invokeCancelEntryDelay() {
        val method = LocationForegroundService::class.java.getDeclaredMethod("cancelEntryDelay")
        method.isAccessible = true
        method.invoke(service)
    }

    private fun invokeOnMotionStateChange(state: MotionState) {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "onMotionStateChange", MotionState::class.java
        )
        method.isAccessible = true
        method.invoke(service, state)
    }

    private fun invokeEnsureMotionDetectorRunning() {
        val method = LocationForegroundService::class.java.getDeclaredMethod("ensureMotionDetectorRunning")
        method.isAccessible = true
        method.invoke(service)
    }

    private fun invokeHandleStationaryChanged(stationary: Boolean) {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "handleStationaryChanged", Boolean::class.javaPrimitiveType
        )
        method.isAccessible = true
        method.invoke(service, stationary)
    }

    private fun invokeMaybeResumeGps() {
        val method = LocationForegroundService::class.java.getDeclaredMethod("maybeResumeGps")
        method.isAccessible = true
        method.invoke(service)
    }

    private fun invokeApplyZoneSettingsIfChanged(zone: GeofenceHelper.Geofence) {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "applyZoneSettingsIfChanged", GeofenceHelper.Geofence::class.java
        )
        method.isAccessible = true
        method.invoke(service, zone)
    }

    private fun geofence(
        name: String,
        lat: Double = 52.52,
        lon: Double = 13.405,
        radius: Double = 100.0,
        pauseOnWifi: Boolean = false,
        pauseOnMotionless: Boolean = false,
        motionlessTimeoutMinutes: Int = 10,
        heartbeatEnabled: Boolean = false,
        heartbeatIntervalMinutes: Int = 15,
        id: Int = name.hashCode()
    ) = GeofenceHelper.Geofence(
        id, name, lat, lon, radius, pauseOnWifi, pauseOnMotionless, motionlessTimeoutMinutes,
        heartbeatEnabled, heartbeatIntervalMinutes
    )

    private fun invokeRemainingHeartbeatDelay(intervalMinutes: Int): Long {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "remainingHeartbeatDelay", Int::class.java
        )
        method.isAccessible = true
        return method.invoke(service, intervalMinutes) as Long
    }

    private fun invokeStartHeartbeat(intervalMinutes: Int, firstDelayMs: Long) {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "startHeartbeat", Int::class.java, Long::class.java
        )
        method.isAccessible = true
        method.invoke(service, intervalMinutes, firstDelayMs)
    }

    private fun invokeCancelHeartbeat() {
        val method = LocationForegroundService::class.java.getDeclaredMethod("cancelHeartbeat")
        method.isAccessible = true
        method.invoke(service)
    }

    private fun invokeGeofenceHeartbeatFired(shouldBeTracking: Boolean = true) {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "handleGeofenceHeartbeatFired", Boolean::class.java
        )
        method.isAccessible = true
        method.invoke(service, shouldBeTracking)
    }

    private fun invokeRecordHeartbeatLocation() = runBlocking {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "recordHeartbeatLocation", kotlin.coroutines.Continuation::class.java
        )
        method.isAccessible = true
        suspendCancellableCoroutine<Unit> { cont ->
            val result = method.invoke(service, cont)
            if (result !== kotlin.coroutines.intrinsics.COROUTINE_SUSPENDED) {
                cont.resumeWith(Result.success(Unit))
            }
        }
    }

    private fun invokeLoadConfigFromIntent(intent: Intent?) {
        val method = LocationForegroundService::class.java.getDeclaredMethod(
            "loadConfigFromIntent", Intent::class.java
        )
        method.isAccessible = true
        method.invoke(service, intent)
    }

    @Test
    fun `loadConfigFromIntent masks endpoint URL when logging config`() {
        mockkObject(ServiceConfig.Companion)
        try {
            every { ServiceConfig.fromDatabase(any()) } returns ServiceConfig(
                endpoint = "https://example.com/api?token=secret123"
            )
            every { AppLogger.maskSensitiveUrlValues(any()) } returns "https://example.com/api?token=secr***"

            val messages = mutableListOf<String>()
            every { AppLogger.d(any(), capture(messages)) } just Runs

            invokeLoadConfigFromIntent(null)

            val configLine = messages.firstOrNull { it.startsWith("Config loaded:") }
            assertNotNull("expected a 'Config loaded' log line", configLine)
            verify { AppLogger.maskSensitiveUrlValues("https://example.com/api?token=secret123") }
            assertTrue("endpoint must be the masked value", configLine!!.contains("endpoint=https://example.com/api?token=secr***"))
            assertFalse("raw credential must not be logged", configLine.contains("secret123"))
        } finally {
            unmockkObject(ServiceConfig.Companion)
        }
    }

    @Test
    fun `loadConfigFromIntent hands the accuracy mode to the ProfileManager`() {
        mockkObject(ServiceConfig.Companion)
        try {
            every { ServiceConfig.fromDatabase(any()) } returns
                ServiceConfig(accuracyMode = LocationAccuracy.BALANCED)

            invokeLoadConfigFromIntent(null)

            verify { profileManager.defaultAccuracyMode = LocationAccuracy.BALANCED }
        } finally {
            unmockkObject(ServiceConfig.Companion)
        }
    }

    @Test
    fun `loadConfigFromIntent hands the global accuracy filter to the ProfileManager only while it is on`() {
        mockkObject(ServiceConfig.Companion)
        try {
            every { ServiceConfig.fromDatabase(any()) } returns
                ServiceConfig(filterInaccurateLocations = true, accuracyThreshold = 20f)
            invokeLoadConfigFromIntent(null)
            verify { profileManager.defaultAccuracyThreshold = 20f }

            every { ServiceConfig.fromDatabase(any()) } returns
                ServiceConfig(filterInaccurateLocations = false, accuracyThreshold = 20f)
            invokeLoadConfigFromIntent(null)
            verify { profileManager.defaultAccuracyThreshold = null }
        } finally {
            unmockkObject(ServiceConfig.Companion)
        }
    }

    @Test
    fun `loadConfigFromIntent forgets the geofence state when reporting is off, so turning it on seeds silently`() {
        mockkObject(ServiceConfig.Companion)
        try {
            every { ServiceConfig.fromDatabase(any()) } returns ServiceConfig(sendInRegions = false)
            every { dbHelper.getSetting(SettingsKeys.GEOFENCE_STATE) } returns "{\"1\":true}"

            invokeLoadConfigFromIntent(null)

            verify { dbHelper.saveSetting(SettingsKeys.GEOFENCE_STATE, "") }
        } finally {
            unmockkObject(ServiceConfig.Companion)
        }
    }

    @Test
    fun `loadConfigFromIntent restores the geofence state when reporting is on`() {
        mockkObject(ServiceConfig.Companion)
        try {
            every { ServiceConfig.fromDatabase(any()) } returns ServiceConfig(sendInRegions = true)
            every { dbHelper.getSetting(SettingsKeys.GEOFENCE_STATE) } returns "{\"1\":true}"
            every { geofenceHelper.getEnabledRegions() } returns listOf(GeofenceHelper.Region(1, "Home", 52.52, 13.405, 100.0))

            invokeLoadConfigFromIntent(null)

            assertEquals(listOf("Home"), getField<GeofenceTransitions>("geofenceTransitions").insideNames)
            verify(exactly = 0) { dbHelper.saveSetting(SettingsKeys.GEOFENCE_STATE, any()) }
        } finally {
            unmockkObject(ServiceConfig.Companion)
        }
    }

    @Test
    fun `loadConfigFromIntent keeps High as the ProfileManager accuracy default`() {
        mockkObject(ServiceConfig.Companion)
        try {
            every { ServiceConfig.fromDatabase(any()) } returns ServiceConfig(accuracyMode = LocationAccuracy.HIGH)

            invokeLoadConfigFromIntent(null)

            verify { profileManager.defaultAccuracyMode = LocationAccuracy.HIGH }
        } finally {
            unmockkObject(ServiceConfig.Companion)
        }
    }

    private val homeGeofence = geofence("Home", 52.50, 13.40, 150.0)
    private val homeRegion = GeofenceHelper.Region(1, "Home", 52.50, 13.40, 150.0)
    private val officeGeofence = geofence("Office", 48.14, 11.58, 200.0)
    private val parkGeofence = geofence("Park", 52.51, 13.35, 100.0)

    // ========================================================================
    // onStartCommand - a lightweight wake reaching a cold service
    // ========================================================================

    /** A fresh instance: `config` is what onStartCommand uses to tell cold from warm. */
    private fun makeCold() {
        setField("config", null)
        every { dbHelper.getAllSettings() } returns mapOf(SettingsKeys.TRACKING_ENABLED to "true")
        every { notificationHelper.buildForegroundNotification(any()) } returns mockk(relaxed = true)
        every { service.startForeground(any<Int>(), any(), any<Int>()) } returns Unit
    }

    private fun trackingOff() {
        every { dbHelper.getAllSettings() } returns mapOf(SettingsKeys.TRACKING_ENABLED to "false")
    }

    /** The stubbed android.jar reports SDK 0, so ServiceCompat calls the two-argument overload. */
    private fun refuseStartForeground() {
        val refused = SecurityException("Starting FGS with type location")
        every { service.startForeground(any<Int>(), any()) } throws refused
        every { service.startForeground(any<Int>(), any(), any<Int>()) } throws refused
    }

    private fun intentFor(action: String?): Intent = mockk(relaxed = true) {
        every { this@mockk.action } returns action
        every { getStringExtra(any()) } returns null
        every { extras } returns null
    }

    @Test
    fun `onStartCommand builds the foreground notification from the service status`() = runServiceTest {
        makeCold()
        every { syncManager.getCachedQueuedCount() } returns 7

        service.onStartCommand(intentFor(null), 0, 1)
        advanceUntilIdle()

        verify { notificationHelper.buildForegroundNotification(match { it.queuedCount == 7 }) }
    }

    @Test
    fun `a start marks the instance started`() = runServiceTest {
        makeCold()
        assertFalse(LocationForegroundService.isStarted)

        service.onStartCommand(intentFor(null), 0, 1)
        advanceUntilIdle()

        assertTrue(LocationForegroundService.isStarted)
    }

    @Test
    fun `onDestroy clears the started flag`() = runServiceTest {
        makeCold()
        service.onStartCommand(intentFor(null), 0, 1)
        advanceUntilIdle()

        invokeOnDestroy()

        assertFalse(LocationForegroundService.isStarted)
    }

    @Test
    fun `a refused start leaves the instance not started`() = runServiceTest {
        makeCold()
        refuseStartForeground()

        service.onStartCommand(intentFor(null), 0, 1)
        advanceUntilIdle()

        assertFalse(LocationForegroundService.isStarted)
    }

    @Test
    fun `onTaskRemoved logs whether the instance was ever started`() = runServiceTest {
        service.onTaskRemoved(null)
        verify { AppLogger.d(any(), "Task removed (started=false)") }

        makeCold()
        service.onStartCommand(intentFor(null), 0, 1)
        advanceUntilIdle()
        service.onTaskRemoved(null)

        verify { AppLogger.d(any(), "Task removed (started=true)") }
    }

    /** Without this, the tracking notification sits over a service that records nothing. */
    @Test
    fun `a lightweight wake on a cold service starts tracking in full`() = runServiceTest {
        makeCold()

        service.onStartCommand(intentFor(LocationForegroundService.ACTION_RECHECK_ZONE), 0, 1)
        advanceUntilIdle()

        verify { service["handleStart"]() }
        verify(exactly = 0) { service["handleZoneRecheckAction"]() }
        verify { dbHelper.saveSetting(SettingsKeys.TRACKING_ENABLED, "true") }
    }

    @Test
    fun `a lightweight action on a live service runs only its own handler`() = runServiceTest {
        makeCold()
        injectDependencies() // restores a non-null config, ie a warm instance

        service.onStartCommand(intentFor(LocationForegroundService.ACTION_RECHECK_ZONE), 0, 1)
        advanceUntilIdle()

        verify { service["handleZoneRecheckAction"]() }
        verify(exactly = 0) { service["handleStart"]() }
    }

    @Test
    fun `a config reload keeps an active profile's values and hands the global ones to the profile manager as defaults`() {
        every { dbHelper.getAllSettings() } returns mapOf("interval" to "5000", "syncInterval" to "0")
        every { profileManager.activeConfig() } returns ProfileManager.ProfileConfig(
            interval = 2000L, distance = 10f, syncInterval = 60,
            conditionType = ProfileConstants.CONDITION_STATIONARY,
            accuracyThreshold = null
        )

        LocationForegroundService::class.java.getDeclaredMethod("loadConfigFromIntent", Intent::class.java)
            .apply { isAccessible = true }.invoke(service, null)

        val config = getField<ServiceConfig>("config")
        assertEquals(2000L, config.interval)
        assertEquals(60, config.syncIntervalSeconds)
        assertEquals(0f, config.minUpdateDistance)
        verify { profileManager.defaultInterval = 5000L }
        verify { profileManager.defaultSyncInterval = 0 }
    }

    /** Promoting a stop into a start would resurrect tracking the user just ended. */
    @Test
    fun `a stop request on a cold service is never promoted`() = runServiceTest {
        makeCold()

        service.onStartCommand(intentFor(LocationForegroundService.ACTION_STOP_REQUEST), 0, 1)
        advanceUntilIdle()

        verify(exactly = 0) { service["handleStart"]() }
        verify { dbHelper.saveSetting(SettingsKeys.TRACKING_ENABLED, "false") }
    }

    /** A stale alarm outliving a user stop must not leave a half-built service behind. */
    @Test
    fun `a lightweight wake on a cold service with tracking off stops it`() = runServiceTest {
        makeCold()
        trackingOff()

        val result = service.onStartCommand(
            intentFor(LocationForegroundService.ACTION_STATIONARY_HEARTBEAT), 0, 1
        )
        advanceUntilIdle()

        assertEquals(android.app.Service.START_NOT_STICKY, result)
        verify { service.stopSelf() }
        verify(exactly = 0) { dbHelper.saveSetting(SettingsKeys.TRACKING_ENABLED, any()) }
    }

    /** Sync Now with tracking off is supported, but the service it creates must not linger. */
    @Test
    fun `a manual flush with tracking off flushes, syncs Colota Server and then stops`() = runServiceTest {
        makeCold()
        trackingOff()

        service.onStartCommand(intentFor(LocationForegroundService.ACTION_MANUAL_FLUSH), 0, 7)
        advanceUntilIdle()

        coVerifyOrder {
            syncManager.manualFlush(userAsked = true)
            syncManager.syncColotaNow()
            // Without the ID Android would also stop a start that is still on its way
            service.stopSelf(7)
        }
    }

    /** The queue of the user's own endpoint waits for its sync condition; only its own Sync now may skip that. */
    @Test
    fun `a Colota Server sync with tracking off leaves the endpoint's queue alone and then stops`() = runServiceTest {
        makeCold()
        trackingOff()

        service.onStartCommand(intentFor(LocationForegroundService.ACTION_SYNC_COLOTA), 0, 7)
        advanceUntilIdle()

        coVerifyOrder {
            syncManager.syncColotaNow()
            service.stopSelf(7)
        }
        coVerify(exactly = 0) { syncManager.manualFlush(any()) }
        verify(exactly = 0) { dbHelper.saveSetting(SettingsKeys.TRACKING_ENABLED, any()) }
    }

    @Test
    fun `a Colota Server sync that ends first doesn't stop the service under a running flush`() = runServiceTest {
        makeCold()
        trackingOff()
        val flushing = CompletableDeferred<Unit>()
        coEvery { syncManager.manualFlush(any()) } coAnswers { flushing.await() }

        service.onStartCommand(intentFor(LocationForegroundService.ACTION_MANUAL_FLUSH), 0, 7)
        service.onStartCommand(intentFor(LocationForegroundService.ACTION_SYNC_COLOTA), 0, 8)
        advanceUntilIdle()
        verify(exactly = 0) { service.stopSelf(any()) }

        flushing.complete(Unit)
        advanceUntilIdle()
        verify(exactly = 1) { service.stopSelf(8) }
    }

    /** Android refuses the location type to a boot start while Location is off; without this the user sees nothing. */
    @Test
    fun `a start refused while location services are off posts the resume notification and retries sooner`() = runServiceTest {
        makeCold()
        every { deviceInfoHelper.isLocationEnabled() } returns false
        refuseStartForeground()
        val stopped = mockk<android.app.Notification>(relaxed = true)
        every { notificationHelper.buildStoppedNotification(NotificationHelper.StopReason.LOCATION_OFF, true) } returns stopped

        val result = service.onStartCommand(intentFor(null), 0, 1)
        advanceUntilIdle()

        assertEquals(android.app.Service.START_NOT_STICKY, result)
        verify { androidNotificationManager.notify(NotificationHelper.STOPPED_NOTIFICATION_ID, stopped) }
        verify { TrackingWatchdogScheduler.scheduleLocationOffRetry(any()) }
        verify(exactly = 0) { TrackingWatchdogScheduler.schedule(any()) }
        verify { service.stopSelf() }
    }

    /** Other refusals are not the user's to fix, so only the watchdog handles them. */
    @Test
    fun `a start refused with location services on posts no notification`() = runServiceTest {
        makeCold()
        refuseStartForeground()

        service.onStartCommand(intentFor(null), 0, 1)
        advanceUntilIdle()

        verify(exactly = 0) { androidNotificationManager.notify(NotificationHelper.STOPPED_NOTIFICATION_ID, any()) }
        verify { TrackingWatchdogScheduler.schedule(any()) }
        verify(exactly = 0) { TrackingWatchdogScheduler.scheduleLocationOffRetry(any()) }
        verify { service.stopSelf() }
    }

    @Test
    fun `tracking started during a manual flush keeps the service`() = runServiceTest {
        makeCold()
        trackingOff()
        every { dbHelper.getSetting(SettingsKeys.TRACKING_ENABLED, any()) } returns "false"
        coEvery { syncManager.manualFlush(any()) } answers {
            every { dbHelper.getSetting(SettingsKeys.TRACKING_ENABLED, any()) } returns "true"
        }

        service.onStartCommand(intentFor(LocationForegroundService.ACTION_MANUAL_FLUSH), 0, 1)
        advanceUntilIdle()

        verify(exactly = 0) { service.stopSelf() }
        verify(exactly = 0) { service.stopSelf(any()) }
    }

    @Test
    fun `a manual flush while tracking leaves the service running`() = runServiceTest {
        makeCold()
        every { dbHelper.getSetting(SettingsKeys.TRACKING_ENABLED, any()) } returns "true"
        injectDependencies()

        service.onStartCommand(intentFor(LocationForegroundService.ACTION_MANUAL_FLUSH), 0, 1)
        advanceUntilIdle()

        coVerify { syncManager.manualFlush(userAsked = true) }
        verify(exactly = 0) { service.stopSelf() }
        verify(exactly = 0) { service.stopSelf(any()) }
    }

}
