package com.Colota.service

import android.location.Location
import com.Colota.bridge.LocationServiceModule
import com.Colota.data.DatabaseHelper
import com.Colota.data.GeofenceHelper
import com.Colota.data.SettingsKeys
import com.Colota.sync.SyncManager
import com.Colota.util.AppLogger
import io.mockk.*
import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class FixRecorderTest {

    private val db = mockk<DatabaseHelper>(relaxed = true)
    private val sync = mockk<SyncManager>(relaxed = true)
    private val geofences = mockk<GeofenceHelper>(relaxed = true)
    private var config = ServiceConfig(endpoint = "https://example.com")
    private val recorder = FixRecorder(db, sync, GeofenceTransitions(geofences, db)) { config }

    private val home = GeofenceHelper.Geofence(
        1, "Home", 52.52, 13.405, 100.0,
        pauseOnWifi = false, pauseOnMotionless = false, motionlessTimeoutMinutes = 10,
        heartbeatEnabled = true, heartbeatIntervalMinutes = 15
    )
    private val homeRegion = GeofenceHelper.Region(1, "Home", 52.52, 13.405, 100.0)

    @Before
    fun setUp() {
        every { db.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) } returns 7L
        every { geofences.getEnabledRegions() } returns listOf(homeRegion)
        mockkObject(AppLogger)
        every { AppLogger.d(any(), any()) } just Runs
        mockkObject(LocationServiceModule)
        every { LocationServiceModule.sendLocationEvent(any(), any(), any()) } returns true
    }

    @After
    fun tearDown() {
        unmockkObject(LocationServiceModule)
        unmockkObject(AppLogger)
    }

    private fun fix(lat: Double = 52.52, atSec: Long = 1_000) = Location("gps").apply {
        latitude = lat
        longitude = 13.405
        accuracy = 10f
        time = atSec * 1_000
    }

    /** The one payload handed to the sync, which must be for the saved row. */
    private fun sentPayload(bypassInterval: Boolean = false): JSONObject {
        val payload = slot<JSONObject>()
        coVerify(exactly = 1) { sync.queueAndSend(7L, capture(payload), bypassInterval) }
        return payload.captured
    }

    private fun sentDeparture(): List<JSONObject> {
        val points = slot<List<Pair<Long, JSONObject>>>()
        coVerify(exactly = 1) { sync.queueAndSendAll(capture(points)) }
        return points.captured.map { it.second }
    }

    private fun JSONObject.inRegions(): List<String>? =
        optJSONArray("inregions")?.let { names -> List(names.length()) { names.getString(it) } }

    @Test
    fun `a fix is saved and sent with what the phone reported`() = runTest {
        config = config.copy(fieldMap = """{"vel":"speed"}""", customFields = """[{"key":"device","value":"phone"}]""")

        recorder.saveFix(fix().apply { altitude = 50.7; speed = 5f; bearing = 90f }, 80, 2, emptyList())

        verify { db.saveLocation(52.52, 13.405, 10.0, 50, 5.0, 90.0, 80, 2, 1_000) }
        val payload = sentPayload()
        assertEquals(1_000L, payload.getLong("tst"))
        assertEquals(5.0, payload.getDouble("speed"), 0.0)
        assertEquals("phone", payload.getString("device"))
    }

    @Test
    fun `altitude and speed the phone did not report stay empty, a missing bearing is north`() = runTest {
        recorder.saveFix(fix(), 80, 2, emptyList())

        verify { db.saveLocation(52.52, 13.405, 10.0, null, null, 0.0, 80, 2, 1_000) }
    }

    @Test
    fun `a heartbeat is a stop at the zone centre that skips the sync interval`() = runTest {
        recorder.saveHeartbeat(home, 80, 2)

        val savedSec = slot<Long>()
        verify { db.saveLocation(52.52, 13.405, 0.0, null, 0.0, 0.0, 80, 2, capture(savedSec)) }
        val payload = sentPayload(bypassInterval = true)
        assertEquals(52.52, payload.getDouble("lat"), 0.0)
        assertEquals(13.405, payload.getDouble("lon"), 0.0)
        assertEquals(savedSec.captured, payload.getLong("tst"))
        assertFalse(payload.has("vel"))
        verify { db.saveSetting(SettingsKeys.HEARTBEAT_LAST_AT, match { it.toLong() / 1_000 == savedSec.captured }) }
    }

    @Test
    fun `an unreachable server does not delay a fix on the map`() = runTest {
        recorder.saveFix(fix(), 80, 2, emptyList())

        coVerifyOrder {
            db.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any())
            LocationServiceModule.sendLocationEvent(any(), 80, 2)
            sync.queueAndSend(any(), any(), any())
        }
    }

    @Test
    fun `an unreachable server delays neither the map nor the heartbeat clock`() = runTest {
        recorder.saveHeartbeat(home, 80, 2)

        coVerifyOrder {
            db.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any())
            LocationServiceModule.sendLocationEvent(any(), 80, 2)
            db.saveSetting(SettingsKeys.HEARTBEAT_LAST_AT, any())
            sync.queueAndSend(any(), any(), any())
        }
    }

    @Test
    fun `the anchor of a departure claims no movement and moves no dot on the map`() = runTest {
        recorder.saveDeparture(home, 999_000, emptyList(), 80, 2)

        verify { db.saveLocation(52.52, 13.405, 0.0, null, null, null, 80, 2, 999) }
        verify(exactly = 0) { LocationServiceModule.sendLocationEvent(any(), any(), any()) }
        val anchor = sentDeparture().single()
        assertEquals(52.52, anchor.getDouble("lat"), 0.0)
        assertEquals(999L, anchor.getLong("tst"))
        assertFalse(anchor.has("vel"))
        // Only a heartbeat moves the heartbeat clock
        verify(exactly = 0) { db.saveSetting(any(), any()) }
    }

    @Test
    fun `leaving a zone over 1 km saves no centre, or the trip would count its radius as well`() = runTest {
        recorder.saveDeparture(home.copy(radius = 1_001.0), 999_000, listOf(fix(lat = 52.6)), 80, 2)

        assertEquals(listOf(52.6), sentDeparture().map { it.getDouble("lat") })
        verify(exactly = 1) { db.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), any()) }
    }

    @Test
    fun `leaving a zone of exactly 1 km still saves its centre`() = runTest {
        recorder.saveDeparture(home.copy(radius = 1_000.0), 999_000, listOf(fix(lat = 52.6)), 80, 2)

        assertEquals(listOf(52.52, 52.6), sentDeparture().map { it.getDouble("lat") })
    }

    @Test
    fun `a departure is saved and on the map before its first send, and goes out in order`() = runTest {
        val first = fix(lat = 52.6, atSec = 1_000)
        val second = fix(lat = 52.61, atSec = 1_005)

        recorder.saveDeparture(home, 999_000, listOf(first, second), 80, 2)

        coVerifyOrder {
            db.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), 999)
            db.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), 1_000)
            LocationServiceModule.sendLocationEvent(first, 80, 2)
            db.saveLocation(any(), any(), any(), any(), any(), any(), any(), any(), 1_005)
            LocationServiceModule.sendLocationEvent(second, 80, 2)
            sync.queueAndSendAll(any())
        }
        assertEquals(listOf(999L, 1_000L, 1_005L), sentDeparture().map { it.getLong("tst") })
    }

    @Test
    fun `a heartbeat names its zone although no fix reached the report during the hold`() = runTest {
        config = config.copy(sendInRegions = true)

        recorder.saveHeartbeat(home, 80, 2)

        assertEquals(listOf("Home"), sentPayload(bypassInterval = true).inRegions())
    }

    @Test
    fun `a departure names the zone on its anchor and not on the fixes outside`() = runTest {
        config = config.copy(sendInRegions = true)

        recorder.saveDeparture(home, 999_000, listOf(fix(lat = 52.6)), 80, 2)

        assertEquals(listOf(listOf("Home"), null), sentDeparture().map { it.inRegions() })
    }

    @Test
    fun `a fix that leaves one zone inside another geofence names that one`() = runTest {
        config = config.copy(sendInRegions = true)
        every { geofences.getEnabledRegions() } returns
            listOf(homeRegion, GeofenceHelper.Region(2, "Town", 52.52, 13.405, 20_000.0))

        recorder.saveDeparture(home, 999_000, listOf(fix(lat = 52.6)), 80, 2)

        assertEquals(listOf(listOf("Home", "Town"), listOf("Town")), sentDeparture().map { it.inRegions() })
    }

    @Test
    fun `a fix keeps the names of the report, whatever its position says`() = runTest {
        config = config.copy(sendInRegions = true)

        recorder.saveFix(fix(), 80, 2, inRegions = listOf("Work"))

        assertEquals(listOf("Work"), sentPayload().inRegions())
    }

    @Test
    fun `points the service places itself carry no geofences while the switch is off`() = runTest {
        recorder.saveHeartbeat(home, 80, 2)
        recorder.saveDeparture(home, 999_000, emptyList(), 80, 2)

        assertFalse(sentPayload(bypassInterval = true).has("inregions"))
        assertFalse(sentDeparture().single().has("inregions"))
    }

    @Test
    fun `an enter carries the names of its fix, a leave dated by an earlier one carries none`() = runTest {
        config = config.copy(sendTransitions = true)
        val earlier = fix(lat = 52.6, atSec = 940)
        val now = fix()

        recorder.sendTransitions(
            listOf(
                GeofenceTransitions.Transition(homeRegion.copy(id = 2, name = "Work"), GeofenceTransitions.Event.LEAVE, earlier),
                GeofenceTransitions.Transition(homeRegion, GeofenceTransitions.Event.ENTER, now)
            ),
            now, listOf("Home"), 80, 2
        )

        val sent = slot<List<JSONObject>>()
        coVerify { sync.queueTransitions(capture(sent), any()) }
        val (leave, enter) = sent.captured
        assertEquals("leave", leave.getString("event"))
        assertEquals(940L, leave.getLong("tst"))
        assertFalse(leave.has("inregions"))
        assertEquals("enter", enter.getString("event"))
        assertEquals(listOf("Home"), enter.inRegions())
    }
}
