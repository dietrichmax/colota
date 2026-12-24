package com.Colota.colotaserver.status

import android.Manifest
import android.app.Application
import android.content.Context
import android.location.LocationManager
import android.os.PowerManager
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.DEVICE_ID
import com.Colota.colotaserver.DeviceInfo
import com.Colota.colotaserver.blocks.PointRows
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.keys.SeedKeys
import com.Colota.colotaserver.openStatus
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.data.DatabaseHelper
import com.Colota.data.SettingsKeys
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import java.util.Base64
import kotlin.random.Random

/** What Devices & access shows about the phone: sealed for this device and sent only when it changes. */
@RunWith(RobolectricTestRunner::class)
class StatusSenderTest {

    private val day = 20787
    private val noon = day * 86_400L + 43_200
    private val seed = Random(1).nextBytes(32)
    private val blockKey = SeedKeys.block(seed)
    private val keyCheck = SeedKeys.keyCheck(seed)
    private val keys = mockk<ColotaKeys> {
        every { blockKey(any()) } answers { if (firstArg<ByteArray>().contentEquals(keyCheck)) blockKey else null }
    }
    private val stored = mutableListOf<ByteArray>()
    private var storeAnswer: Answer<Unit> = Answer.Ok(Unit)
    private val api = mockk<ColotaApi> {
        coEvery { device() } returns Answer.Ok(DeviceInfo(DEVICE_ID, "anna@example.com", "YWNj", 1))
        coEvery { storeStatus(any()) } answers {
            stored += firstArg<ByteArray>()
            storeAnswer
        }
    }
    private var facts =
        StatusSender.PhoneFacts(
            "Pixel 7", "16", "1.23.0",
            locationOn = true, locationAlways = true, locationPrecise = true, batteryOptimized = false
        )
    private var nowMs = noon * 1000
    private lateinit var db: DatabaseHelper
    private lateinit var sender: StatusSender

    @Before
    fun setUp() {
        resetSingleton()
        db = DatabaseHelper.getInstance(ApplicationProvider.getApplicationContext())
        ColotaSync(db, keys).start(base64(Random(4).nextBytes(16)), base64(Random(5).nextBytes(16)), keyCheck)
        db.saveSetting(SettingsKeys.TRACKING_ENABLED, "true")
        sender = StatusSender(db, keys, { facts }) { nowMs }
    }

    @After
    fun tearDown() {
        db.close()
        resetSingleton()
    }

    @Test
    fun `the browser opens the status for this device and reads what the phone says`() = runBlocking {
        db.saveLocation(latitude = 48.0, longitude = 11.5, timestamp = day * 86_400L + 100)
        db.saveLocation(latitude = 48.0, longitude = 11.5, timestamp = day * 86_400L + 200)
        assertEquals(Answer.Ok(Unit), sender.send(api, newest() - 1))

        val status = lastSent()
        assertEquals(noon, status.getLong("sealed"))
        assertEquals(listOf("Pixel 7", "16", "1.23.0"), listOf("model", "android", "app").map(status::getString))
        assertEquals(
            listOf(true, true, true, true, false),
            listOf("tracking", "locationOn", "locationAlways", "locationPrecise", "batteryOptimized")
                .map(status::getBoolean)
        )
        assertEquals("Only the points up to the pass's start", 1, status.getInt("unsent"))
        assertEquals(day * 86_400L + 100, status.getLong("unsentSince"))
    }

    @Test
    fun `the same status goes once until a field changes, six hours pass or the phone ID changes`() = runBlocking {
        assertEquals(Answer.Ok(Unit), sender.send(api, newest()))
        assertNull(sender.send(api, newest()))
        assertEquals(1, stored.size)

        facts = facts.copy(locationOn = false)
        sender.send(api, newest())
        assertEquals(2, stored.size)
        assertNull(sender.send(api, newest()))

        nowMs += StatusSender.REFRESH_MS
        sender.send(api, newest())
        assertEquals(3, stored.size)

        // A takeover or a new account in the same process: the new device has no status yet.
        db.writableDatabase.execSQL("UPDATE colota_state SET device = ?", arrayOf(base64(Random(6).nextBytes(16))))
        sender.send(api, newest())
        assertEquals(4, stored.size)
    }

    @Test
    fun `a status the server didn't take goes again on the next try`() = runBlocking {
        storeAnswer = Answer.Retry(503)
        assertEquals(Answer.Retry(503), sender.send(api, newest()))
        coEvery { api.device() } returns Answer.RateLimited(60)
        assertEquals(Answer.RateLimited(60), sender.send(api, newest()))
        assertEquals("Nothing is sealed without the device ID", 1, stored.size)

        coEvery { api.device() } returns Answer.Ok(DeviceInfo(DEVICE_ID, "anna@example.com", "YWNj", 1))
        storeAnswer = Answer.Ok(Unit)
        assertEquals(Answer.Ok(Unit), sender.send(api, newest()))
        assertEquals(2, stored.size)
    }

    @Test
    fun `tracking is the switch, so the status after a stop says it is off`() = runBlocking {
        sender.send(api, newest())
        assertTrue(lastSent().getBoolean("tracking"))

        db.saveSetting(SettingsKeys.TRACKING_ENABLED, "false")
        sender.send(api, newest())
        assertFalse(lastSent().getBoolean("tracking"))
    }

    @Test
    fun `nothing goes out without a sync state or the block key of its seed`() = runBlocking {
        every { keys.blockKey(any()) } returns null
        assertNull(sender.send(api, newest()))

        every { keys.blockKey(any()) } returns blockKey
        db.writableDatabase.execSQL("DELETE FROM colota_state")
        assertNull(sender.send(api, newest()))
        coVerify(exactly = 0) { api.device() }
    }

    @Test
    fun `the phone's facts are what Android says, so a missing permission or exemption shows as a problem`() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val power = shadowOf(app.getSystemService(PowerManager::class.java))
        shadowOf(app).denyPermissions(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        power.setIgnoringBatteryOptimizations(app.packageName, false)
        assertEquals(false to true, StatusSender.facts(app).let { it.locationAlways to it.batteryOptimized })

        shadowOf(app).grantPermissions(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        power.setIgnoringBatteryOptimizations(app.packageName, true)
        assertEquals(true to false, StatusSender.facts(app).let { it.locationAlways to it.batteryOptimized })
    }

    @Test
    fun `each location field says its own thing, so the browser names the right setting`() = runBlocking {
        val names = listOf("locationOn", "locationAlways", "locationPrecise")
        val fine = facts
        val off = listOf(
            fine.copy(locationOn = false), fine.copy(locationAlways = false), fine.copy(locationPrecise = false)
        )
        for ((index, broken) in off.withIndex()) {
            facts = broken
            sender.send(api, newest())
            val status = lastSent()
            assertEquals(listOf(names[index]), names.filterNot(status::getBoolean))
        }
    }

    @Test
    fun `location switched off or only allowed roughly shows as a problem, though the phone keeps its contact`() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val location = shadowOf(app.getSystemService(LocationManager::class.java))
        location.setLocationEnabled(false)
        shadowOf(app).denyPermissions(Manifest.permission.ACCESS_FINE_LOCATION)
        shadowOf(app).grantPermissions(Manifest.permission.ACCESS_COARSE_LOCATION)
        assertEquals(false to false, StatusSender.facts(app).let { it.locationOn to it.locationPrecise })

        location.setLocationEnabled(true)
        shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION)
        assertEquals(true to true, StatusSender.facts(app).let { it.locationOn to it.locationPrecise })
    }

    private fun newest() = PointRows.newestId(db.readableDatabase)

    private fun lastSent() = JSONObject(String(openStatus(stored.last(), DEVICE_ID, blockKey)).trimEnd(' '))

    private fun resetSingleton() {
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
        ApplicationProvider.getApplicationContext<Context>().deleteDatabase(DatabaseHelper.DATABASE_NAME)
    }

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
}
