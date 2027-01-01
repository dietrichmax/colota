/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.data

import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import com.Colota.util.AppLogger
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import io.mockk.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

/**
 * Tests for ProfileHelper cache behavior and public API contracts.
 * Database interactions are mocked since unit tests don't have SQLite.
 */
class ProfileHelperTest {

    private lateinit var mockDb: SQLiteDatabase
    private lateinit var mockDbHelper: DatabaseHelper

    @Before
    fun setup() {
        mockDb = mockk(relaxed = true)
        mockDbHelper = mockk {
            every { readableDatabase } returns mockDb
            every { writableDatabase } returns mockDb
            every { requireNotRestoring() } just Runs
        }

        // Use reflection to set the singleton for tests
        mockkObject(DatabaseHelper.Companion)
        every { DatabaseHelper.getInstance(any()) } returns mockDbHelper

        mockkObject(AppLogger)
        every { AppLogger.d(any(), any()) } just Runs
        every { AppLogger.i(any(), any()) } just Runs
        every { AppLogger.w(any(), any()) } just Runs
        every { AppLogger.e(any(), any(), any()) } just Runs
    }

    @After
    fun tearDown() {
        unmockkObject(AppLogger)
        unmockkObject(DatabaseHelper.Companion)
    }

    private fun mockCursorWithProfiles(profiles: List<Map<String, Any?>>): Cursor {
        val cursor = mockk<Cursor>(relaxed = true)
        var position = -1

        every { cursor.moveToNext() } answers {
            position++
            position < profiles.size
        }

        // Column index mapping
        val columns = listOf(
            "id", "name", "interval_ms", "min_update_distance",
            "sync_interval_seconds", "priority", "condition_type",
            "speed_threshold", "wifi_ssid", "bluetooth_address", "bluetooth_name",
            "deactivation_delay_seconds", "activation_delay_seconds", "enabled", "created_at",
            "accuracy_threshold"
        )

        for ((idx, col) in columns.withIndex()) {
            every { cursor.getColumnIndexOrThrow(col) } returns idx
        }

        every { cursor.getInt(any()) } answers {
            val col = firstArg<Int>()
            val profile = profiles[position]
            val key = columns[col]
            (profile[key] as? Number)?.toInt() ?: 0
        }

        every { cursor.getLong(any()) } answers {
            val col = firstArg<Int>()
            val profile = profiles[position]
            val key = columns[col]
            (profile[key] as? Number)?.toLong() ?: 0L
        }

        every { cursor.getFloat(any()) } answers {
            val col = firstArg<Int>()
            val profile = profiles[position]
            val key = columns[col]
            (profile[key] as? Number)?.toFloat() ?: 0f
        }

        every { cursor.getString(any()) } answers {
            val col = firstArg<Int>()
            val profile = profiles[position]
            val key = columns[col]
            profile[key] as? String ?: ""
        }

        every { cursor.isNull(any()) } answers {
            val col = firstArg<Int>()
            val profile = profiles[position]
            val key = columns[col]
            profile[key] == null
        }

        every { cursor.close() } just Runs

        return cursor
    }

    @Test
    fun `getEnabledProfiles asks for priority then id, so equal priorities go to the older profile`() {
        val cursor = mockCursorWithProfiles(emptyList())
        val order = slot<String>()
        every { mockDb.query(any(), any(), eq("enabled = 1"), any(), any(), any(), capture(order)) } returns cursor

        ProfileHelper(mockk(relaxed = true)).getEnabledProfiles()

        assertEquals("priority DESC, id ASC", order.captured)
    }

    @Test
    fun `getEnabledProfiles returns profiles from database`() {
        val cursor = mockCursorWithProfiles(listOf(
            mapOf(
                "id" to 1, "name" to "Charging", "interval_ms" to 10000L,
                "min_update_distance" to 0f, "sync_interval_seconds" to 0,
                "priority" to 10, "condition_type" to "charging",
                "speed_threshold" to null, "deactivation_delay_seconds" to 60
            )
        ))

        every { mockDb.query(any(), any(), eq("enabled = 1"), any(), any(), any(), any()) } returns cursor

        val helper = ProfileHelper(mockk(relaxed = true))
        val profiles = helper.getEnabledProfiles()

        assertEquals(1, profiles.size)
        assertEquals("Charging", profiles[0].name)
        assertEquals(10000L, profiles[0].intervalMs)
        assertEquals("charging", profiles[0].conditionType)
        assertNull(profiles[0].speedThreshold)
        assertNull(profiles[0].wifiSsid)
        assertNull(profiles[0].bluetoothAddress)
    }

    @Test
    fun `getEnabledProfiles caches results on second call`() {
        val cursor = mockCursorWithProfiles(listOf(
            mapOf(
                "id" to 1, "name" to "Test", "interval_ms" to 5000L,
                "min_update_distance" to 0f, "sync_interval_seconds" to 0,
                "priority" to 10, "condition_type" to "charging",
                "speed_threshold" to null, "deactivation_delay_seconds" to 30
            )
        ))

        every { mockDb.query(any(), any(), eq("enabled = 1"), any(), any(), any(), any()) } returns cursor

        val helper = ProfileHelper(mockk(relaxed = true))

        helper.getEnabledProfiles()
        helper.getEnabledProfiles()

        // Query should only be called once due to caching
        verify(exactly = 1) { mockDb.query(any(), any(), eq("enabled = 1"), any(), any(), any(), any()) }
    }

    @Test
    fun `invalidateCache causes reload on next call`() {
        val cursor1 = mockCursorWithProfiles(listOf(
            mapOf(
                "id" to 1, "name" to "V1", "interval_ms" to 5000L,
                "min_update_distance" to 0f, "sync_interval_seconds" to 0,
                "priority" to 10, "condition_type" to "charging",
                "speed_threshold" to null, "deactivation_delay_seconds" to 30
            )
        ))
        val cursor2 = mockCursorWithProfiles(listOf(
            mapOf(
                "id" to 1, "name" to "V2", "interval_ms" to 10000L,
                "min_update_distance" to 0f, "sync_interval_seconds" to 0,
                "priority" to 10, "condition_type" to "charging",
                "speed_threshold" to null, "deactivation_delay_seconds" to 30
            )
        ))

        every { mockDb.query(any(), any(), eq("enabled = 1"), any(), any(), any(), any()) } returnsMany listOf(cursor1, cursor2)

        val helper = ProfileHelper(mockk(relaxed = true))

        val first = helper.getEnabledProfiles()
        assertEquals("V1", first[0].name)

        helper.invalidateCache()

        val second = helper.getEnabledProfiles()
        assertEquals("V2", second[0].name)

        verify(exactly = 2) { mockDb.query(any(), any(), eq("enabled = 1"), any(), any(), any(), any()) }
    }

    @Test
    fun `getEnabledProfiles returns empty list on database error`() {
        every { mockDb.query(any(), any(), eq("enabled = 1"), any(), any(), any(), any()) } throws RuntimeException("DB error")

        val helper = ProfileHelper(mockk(relaxed = true))
        val profiles = helper.getEnabledProfiles()

        assertTrue(profiles.isEmpty())
    }

    @Test
    fun `getEnabledProfiles handles speed threshold`() {
        val cursor = mockCursorWithProfiles(listOf(
            mapOf(
                "id" to 1, "name" to "Fast", "interval_ms" to 2000L,
                "min_update_distance" to 10f, "sync_interval_seconds" to 0,
                "priority" to 15, "condition_type" to "speed_above",
                "speed_threshold" to 13.89f, "deactivation_delay_seconds" to 30
            )
        ))

        every { mockDb.query(any(), any(), eq("enabled = 1"), any(), any(), any(), any()) } returns cursor

        val helper = ProfileHelper(mockk(relaxed = true))
        val profiles = helper.getEnabledProfiles()

        assertEquals(1, profiles.size)
        assertEquals(13.89f, profiles[0].speedThreshold!!, 0.01f)
        assertEquals("speed_above", profiles[0].conditionType)
    }

    @Test
    fun `getEnabledProfiles reads the wifi SSID`() {
        val cursor = mockCursorWithProfiles(listOf(
            mapOf(
                "id" to 1, "name" to "Home", "interval_ms" to 60000L,
                "min_update_distance" to 10f, "sync_interval_seconds" to 300,
                "priority" to 15, "condition_type" to "wifi_ssid",
                "speed_threshold" to null, "wifi_ssid" to "HomeNet",
                "deactivation_delay_seconds" to 60
            )
        ))

        every { mockDb.query(any(), any(), eq("enabled = 1"), any(), any(), any(), any()) } returns cursor

        val helper = ProfileHelper(mockk(relaxed = true))
        val profiles = helper.getEnabledProfiles()

        assertEquals(1, profiles.size)
        assertEquals("wifi_ssid", profiles[0].conditionType)
        assertEquals("HomeNet", profiles[0].wifiSsid)
    }

    @Test
    fun `getProfilesAsArray reads the wifi SSID`() {
        // The reader behind the profile list; a broken column read here only shows up on device.
        val cursor = mockCursorWithProfiles(listOf(
            mapOf(
                "id" to 1, "name" to "Home", "interval_ms" to 60000L,
                "min_update_distance" to 10f, "sync_interval_seconds" to 300,
                "priority" to 15, "condition_type" to "wifi_ssid",
                "speed_threshold" to null, "wifi_ssid" to "HomeNet",
                "deactivation_delay_seconds" to 60, "activation_delay_seconds" to 0,
                "enabled" to 1, "created_at" to 0
            )
        ))
        every { mockDb.query(any(), any(), any(), any(), any(), any(), any()) } returns cursor

        mockkStatic(Arguments::class)
        try {
            val map = mockk<WritableMap>(relaxed = true)
            every { Arguments.createArray() } returns mockk(relaxed = true)
            every { Arguments.createMap() } returns map

            ProfileHelper(mockk(relaxed = true)).getProfilesAsArray()

            verify { map.putString("wifiSsid", "HomeNet") }
        } finally {
            unmockkStatic(Arguments::class)
        }
    }

    @Test
    fun `getEnabledProfiles reads the accuracy threshold, and null where the profile follows the global filter`() {
        val cursor = mockCursorWithProfiles(listOf(
            mapOf(
                "id" to 1, "name" to "Driving", "interval_ms" to 2000L,
                "min_update_distance" to 10f, "sync_interval_seconds" to 0,
                "priority" to 15, "condition_type" to "speed_above",
                "speed_threshold" to 13.89f, "deactivation_delay_seconds" to 30,
                "accuracy_threshold" to 200f
            ),
            mapOf(
                "id" to 2, "name" to "Charging", "interval_ms" to 10000L,
                "min_update_distance" to 0f, "sync_interval_seconds" to 0,
                "priority" to 10, "condition_type" to "charging",
                "speed_threshold" to null, "deactivation_delay_seconds" to 60,
                "accuracy_threshold" to null
            )
        ))
        every { mockDb.query(any(), any(), eq("enabled = 1"), any(), any(), any(), any()) } returns cursor

        val profiles = ProfileHelper(mockk(relaxed = true)).getEnabledProfiles()

        assertEquals(200f, profiles[0].accuracyThreshold!!, 0.01f)
        assertNull(profiles[1].accuracyThreshold)
    }

    @Test
    fun `getProfilesAsArray hands the accuracy threshold to the editor, null when unset`() {
        val cursor = mockCursorWithProfiles(listOf(
            mapOf(
                "id" to 1, "name" to "Driving", "interval_ms" to 2000L,
                "min_update_distance" to 10f, "sync_interval_seconds" to 0,
                "priority" to 15, "condition_type" to "speed_above",
                "speed_threshold" to 13.89f, "deactivation_delay_seconds" to 30,
                "activation_delay_seconds" to 0, "enabled" to 1, "created_at" to 0,
                "accuracy_threshold" to 200f
            ),
            mapOf(
                "id" to 2, "name" to "Charging", "interval_ms" to 10000L,
                "min_update_distance" to 0f, "sync_interval_seconds" to 0,
                "priority" to 10, "condition_type" to "charging",
                "speed_threshold" to null, "deactivation_delay_seconds" to 60,
                "activation_delay_seconds" to 0, "enabled" to 1, "created_at" to 0,
                "accuracy_threshold" to null
            )
        ))
        every { mockDb.query(any(), any(), any(), any(), any(), any(), any()) } returns cursor

        mockkStatic(Arguments::class)
        try {
            val map = mockk<WritableMap>(relaxed = true)
            every { Arguments.createArray() } returns mockk(relaxed = true)
            every { Arguments.createMap() } returns map

            ProfileHelper(mockk(relaxed = true)).getProfilesAsArray()

            verify { map.putDouble("accuracyThreshold", 200.0) }
            verify { map.putNull("accuracyThreshold") }
        } finally {
            unmockkStatic(Arguments::class)
        }
    }

    @Test
    fun `getEnabledProfiles reads the Bluetooth device address`() {
        val cursor = mockCursorWithProfiles(listOf(
            mapOf(
                "id" to 1, "name" to "Car", "interval_ms" to 5000L,
                "min_update_distance" to 0f, "sync_interval_seconds" to 60,
                "priority" to 20, "condition_type" to "bluetooth_device",
                "speed_threshold" to null, "wifi_ssid" to null,
                "bluetooth_address" to "AA:BB:CC:DD:EE:FF", "bluetooth_name" to "My Car",
                "deactivation_delay_seconds" to 60
            )
        ))

        every { mockDb.query(any(), any(), eq("enabled = 1"), any(), any(), any(), any()) } returns cursor

        val profiles = ProfileHelper(mockk(relaxed = true)).getEnabledProfiles()

        assertEquals(1, profiles.size)
        assertEquals("bluetooth_device", profiles[0].conditionType)
        assertEquals("AA:BB:CC:DD:EE:FF", profiles[0].bluetoothAddress)
    }

    @Test
    fun `getProfilesAsArray reads the Bluetooth device`() {
        val cursor = mockCursorWithProfiles(listOf(
            mapOf(
                "id" to 1, "name" to "Car", "interval_ms" to 5000L,
                "min_update_distance" to 0f, "sync_interval_seconds" to 60,
                "priority" to 20, "condition_type" to "bluetooth_device",
                "speed_threshold" to null, "wifi_ssid" to null,
                "bluetooth_address" to "AA:BB:CC:DD:EE:FF", "bluetooth_name" to "My Car",
                "deactivation_delay_seconds" to 60, "activation_delay_seconds" to 0,
                "enabled" to 1, "created_at" to 0
            )
        ))
        every { mockDb.query(any(), any(), any(), any(), any(), any(), any()) } returns cursor

        mockkStatic(Arguments::class)
        try {
            val map = mockk<WritableMap>(relaxed = true)
            every { Arguments.createArray() } returns mockk(relaxed = true)
            every { Arguments.createMap() } returns map

            ProfileHelper(mockk(relaxed = true)).getProfilesAsArray()

            verify { map.putString("bluetoothAddress", "AA:BB:CC:DD:EE:FF") }
            verify { map.putString("bluetoothName", "My Car") }
        } finally {
            unmockkStatic(Arguments::class)
        }
    }

    @Test
    fun `getEnabledProfiles reads activation delay`() {
        val cursor = mockCursorWithProfiles(listOf(
            mapOf(
                "id" to 1, "name" to "Fast", "interval_ms" to 2000L,
                "min_update_distance" to 0f, "sync_interval_seconds" to 0,
                "priority" to 15, "condition_type" to "speed_above",
                "speed_threshold" to 13.89f, "deactivation_delay_seconds" to 30,
                "activation_delay_seconds" to 12
            )
        ))

        every { mockDb.query(any(), any(), eq("enabled = 1"), any(), any(), any(), any()) } returns cursor

        val helper = ProfileHelper(mockk(relaxed = true))
        val profiles = helper.getEnabledProfiles()

        assertEquals(1, profiles.size)
        assertEquals(12, profiles[0].activationDelaySeconds)
    }

    @Test
    fun `getEnabledProfiles defaults activation delay to zero when column is zero`() {
        val cursor = mockCursorWithProfiles(listOf(
            mapOf(
                "id" to 1, "name" to "Charging", "interval_ms" to 10000L,
                "min_update_distance" to 0f, "sync_interval_seconds" to 0,
                "priority" to 10, "condition_type" to "charging",
                "speed_threshold" to null, "deactivation_delay_seconds" to 60
            )
        ))

        every { mockDb.query(any(), any(), eq("enabled = 1"), any(), any(), any(), any()) } returns cursor

        val helper = ProfileHelper(mockk(relaxed = true))
        val profiles = helper.getEnabledProfiles()

        assertEquals(0, profiles[0].activationDelaySeconds)
    }

    @Test
    fun `deleteProfile calls database delete`() {
        every { mockDb.delete(any(), any(), any()) } returns 1

        val helper = ProfileHelper(mockk(relaxed = true))
        val result = helper.deleteProfile(42)

        assertTrue(result)
        verify { mockDb.delete(DatabaseHelper.TABLE_PROFILES, "id = ?", arrayOf("42")) }
    }

    @Test
    fun `deleteProfile returns false when no rows affected`() {
        every { mockDb.delete(any(), any(), any()) } returns 0

        val helper = ProfileHelper(mockk(relaxed = true))
        val result = helper.deleteProfile(999)

        assertFalse(result)
    }

    /** The restore replaces the database, so an edit saved now would be gone without a message. */
    @Test
    fun `a restore refuses every profile edit`() {
        every { mockDbHelper.requireNotRestoring() } throws IllegalStateException("restoring")
        val helper = ProfileHelper(mockk(relaxed = true))

        assertThrows(IllegalStateException::class.java) {
            helper.insertProfile(
                name = "Driving",
                intervalMs = 5_000,
                minUpdateDistance = 0f,
                syncIntervalSeconds = 0,
                priority = 10,
                conditionType = "charging",
                speedThreshold = null,
                wifiSsid = null,
                bluetoothAddress = null,
                bluetoothName = null,
                deactivationDelaySeconds = 30,
                activationDelaySeconds = 0,
                accuracyThreshold = null
            )
        }
        assertThrows(IllegalStateException::class.java) { helper.updateProfile(1, enabled = false) }
        assertThrows(IllegalStateException::class.java) { helper.deleteProfile(1) }

        verify(exactly = 0) { mockDbHelper.writableDatabase }
    }
}
