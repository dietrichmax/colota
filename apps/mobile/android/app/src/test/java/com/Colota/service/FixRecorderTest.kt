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

    private fun JSONObject.inRegions(): List<String>? =
        optJSONArray("inregions")?.let { names -> List(names.length()) { names.getString(it) } }

    @Test
    fun `a fix is saved and sent with what the phone reported`() = runTest {
        config = config.copy(fieldMap = """{"vel":"speed"}""", customFields = """[{"key":"device","value":"phone"}]""")

        recorder.saveFix(fix().apply { altitude = 50.7; speed = 5f; bearing = 90f }, 80, 2, inRegions = null)

        verify { db.saveLocation(52.52, 13.405, 10.0, 50, 5.0, 90.0, 80, 2, 1_000) }
        val payload = sentPayload()
        assertEquals(1_000L, payload.getLong("tst"))
        assertEquals(5.0, payload.getDouble("speed"), 0.0)
        assertEquals("phone", payload.getString("device"))
    }

    @Test
    fun `altitude and speed the phone did not report stay empty, a missing bearing is north`() = runTest {
        recorder.saveFix(fix(), 80, 2, inRegions = null)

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
        recorder.saveFix(fix(), 80, 2, inRegions = null)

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
    fun `an anchor claims no movement, moves no dot on the map and waits for the sync interval`() = runTest {
        recorder.saveAnchor(home, 999_000, 80, 2)

        verify { db.saveLocation(52.52, 13.405, 0.0, null, null, null, 80, 2, 999) }
        verify(exactly = 0) { LocationServiceModule.sendLocationEvent(any(), any(), any()) }
        val payload = sentPayload()
        assertEquals(52.52, payload.getDouble("lat"), 0.0)
        assertEquals(999L, payload.getLong("tst"))
        assertFalse(payload.has("vel"))
        // Only a heartbeat moves the heartbeat clock
        verify(exactly = 0) { db.saveSetting(any(), any()) }
    }

    @Test
    fun `a heartbeat names its zone although no fix reached the report during the hold`() = runTest {
        config = config.copy(sendInRegions = true)

        recorder.saveHeartbeat(home, 80, 2)

        assertEquals(listOf("Home"), sentPayload(bypassInterval = true).inRegions())
    }

    @Test
    fun `the departure anchor names the zone it leaves`() = runTest {
        config = config.copy(sendInRegions = true)

        recorder.saveAnchor(home, 999_000, 80, 2)

        assertEquals(listOf("Home"), sentPayload().inRegions())
    }

    @Test
    fun `a fix the report did not place gets the names at its position`() = runTest {
        config = config.copy(sendInRegions = true)

        recorder.saveFix(fix(), 80, 2, inRegions = null)

        assertEquals(listOf("Home"), sentPayload().inRegions())
    }

    @Test
    fun `a fix the report placed keeps the names of the report`() = runTest {
        config = config.copy(sendInRegions = true)

        recorder.saveFix(fix(), 80, 2, inRegions = emptyList())

        assertFalse(sentPayload().has("inregions"))
    }

    @Test
    fun `points the service places itself carry no geofences while the switch is off`() = runTest {
        recorder.saveHeartbeat(home, 80, 2)
        recorder.saveAnchor(home, 999_000, 80, 2)

        assertFalse(sentPayload(bypassInterval = true).has("inregions"))
        assertFalse(sentPayload().has("inregions"))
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
        coVerify { sync.queueTransitions(capture(sent)) }
        val (leave, enter) = sent.captured
        assertEquals("leave", leave.getString("event"))
        assertEquals(940L, leave.getLong("tst"))
        assertFalse(leave.has("inregions"))
        assertEquals("enter", enter.getString("event"))
        assertEquals(listOf("Home"), enter.inRegions())
    }
}
