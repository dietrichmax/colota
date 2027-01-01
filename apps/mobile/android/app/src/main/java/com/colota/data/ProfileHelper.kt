/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.data

import android.content.ContentValues
import android.content.Context
import com.Colota.util.AppLogger
import com.Colota.service.ProfileConstants
import com.Colota.util.TimedCache
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableArray

class ProfileHelper(private val context: Context) {

    private val dbHelper by lazy { DatabaseHelper.getInstance(context) }

    private val profileCache = TimedCache(ProfileConstants.CACHE_TTL_MS) { loadEnabledProfilesFromDB() }

    data class CachedProfile(
        val id: Int,
        val name: String,
        val intervalMs: Long,
        val minUpdateDistance: Float,
        val syncIntervalSeconds: Int,
        val priority: Int,
        val conditionType: String,
        val speedThreshold: Float?,
        /** The network the profile matches by name; null for every other condition. */
        val wifiSsid: String? = null,
        /** The paired device's MAC address the profile matches; null for every other condition. */
        val bluetoothAddress: String? = null,
        val deactivationDelaySeconds: Int,
        val activationDelaySeconds: Int,
        /** Replaces the global accuracy filter while the profile is active; null keeps the global one. */
        val accuracyThreshold: Float? = null,
    )

    companion object {
        private const val TAG = "ProfileHelper"
    }

    fun invalidateCache() {
        profileCache.invalidate()
        AppLogger.d(TAG, "Profile cache invalidated")
    }

    fun getEnabledProfiles(): List<CachedProfile> = profileCache.get()

    private fun loadEnabledProfilesFromDB(): List<CachedProfile> {
        return try {
            val profiles = mutableListOf<CachedProfile>()
            dbHelper.readableDatabase.query(
                DatabaseHelper.TABLE_PROFILES,
                arrayOf(
                    "id", "name", "interval_ms", "min_update_distance",
                    "sync_interval_seconds", "priority", "condition_type",
                    "speed_threshold", "wifi_ssid", "bluetooth_address", "deactivation_delay_seconds",
                    "activation_delay_seconds", "accuracy_threshold",
                ),
                "enabled = 1",
                null, null, null,
                "priority DESC, id ASC"
            ).use { cursor ->
                val idIdx = cursor.getColumnIndexOrThrow("id")
                val nameIdx = cursor.getColumnIndexOrThrow("name")
                val intervalIdx = cursor.getColumnIndexOrThrow("interval_ms")
                val minDistIdx = cursor.getColumnIndexOrThrow("min_update_distance")
                val syncIdx = cursor.getColumnIndexOrThrow("sync_interval_seconds")
                val priorityIdx = cursor.getColumnIndexOrThrow("priority")
                val conditionIdx = cursor.getColumnIndexOrThrow("condition_type")
                val speedIdx = cursor.getColumnIndexOrThrow("speed_threshold")
                val wifiSsidIdx = cursor.getColumnIndexOrThrow("wifi_ssid")
                val btAddressIdx = cursor.getColumnIndexOrThrow("bluetooth_address")
                val delayIdx = cursor.getColumnIndexOrThrow("deactivation_delay_seconds")
                val activationDelayIdx = cursor.getColumnIndexOrThrow("activation_delay_seconds")
                val accuracyIdx = cursor.getColumnIndexOrThrow("accuracy_threshold")

                while (cursor.moveToNext()) {
                    profiles.add(CachedProfile(
                        id = cursor.getInt(idIdx),
                        name = cursor.getString(nameIdx),
                        intervalMs = cursor.getLong(intervalIdx),
                        minUpdateDistance = cursor.getFloat(minDistIdx),
                        syncIntervalSeconds = cursor.getInt(syncIdx),
                        priority = cursor.getInt(priorityIdx),
                        conditionType = cursor.getString(conditionIdx),
                        speedThreshold = if (cursor.isNull(speedIdx)) null else cursor.getFloat(speedIdx),
                        wifiSsid = if (cursor.isNull(wifiSsidIdx)) null else cursor.getString(wifiSsidIdx),
                        bluetoothAddress = if (cursor.isNull(btAddressIdx)) null else cursor.getString(btAddressIdx),
                        deactivationDelaySeconds = cursor.getInt(delayIdx),
                        activationDelaySeconds = cursor.getInt(activationDelayIdx),
                        accuracyThreshold = if (cursor.isNull(accuracyIdx)) null else cursor.getFloat(accuracyIdx),
                    ))
                }
            }
            profiles
        } catch (e: Exception) {
            AppLogger.e(TAG, "Failed to load profiles", e)
            emptyList()
        }
    }

    fun getProfilesAsArray(): WritableArray {
        val array = Arguments.createArray()

        try {
            dbHelper.readableDatabase.query(
                DatabaseHelper.TABLE_PROFILES,
                null, null, null, null, null,
                "priority DESC, id ASC"
            ).use { cursor ->
                val idIdx = cursor.getColumnIndexOrThrow("id")
                val nameIdx = cursor.getColumnIndexOrThrow("name")
                val intervalIdx = cursor.getColumnIndexOrThrow("interval_ms")
                val minDistIdx = cursor.getColumnIndexOrThrow("min_update_distance")
                val syncIdx = cursor.getColumnIndexOrThrow("sync_interval_seconds")
                val priorityIdx = cursor.getColumnIndexOrThrow("priority")
                val conditionIdx = cursor.getColumnIndexOrThrow("condition_type")
                val speedIdx = cursor.getColumnIndexOrThrow("speed_threshold")
                val wifiSsidIdx = cursor.getColumnIndexOrThrow("wifi_ssid")
                val btAddressIdx = cursor.getColumnIndexOrThrow("bluetooth_address")
                val btNameIdx = cursor.getColumnIndexOrThrow("bluetooth_name")
                val delayIdx = cursor.getColumnIndexOrThrow("deactivation_delay_seconds")
                val activationDelayIdx = cursor.getColumnIndexOrThrow("activation_delay_seconds")
                val accuracyIdx = cursor.getColumnIndexOrThrow("accuracy_threshold")
                val enabledIdx = cursor.getColumnIndexOrThrow("enabled")
                val createdIdx = cursor.getColumnIndexOrThrow("created_at")

                while (cursor.moveToNext()) {
                    array.pushMap(Arguments.createMap().apply {
                        putInt("id", cursor.getInt(idIdx))
                        putString("name", cursor.getString(nameIdx))
                        putDouble("intervalMs", cursor.getLong(intervalIdx).toDouble())
                        putDouble("minUpdateDistance", cursor.getFloat(minDistIdx).toDouble())
                        putInt("syncIntervalSeconds", cursor.getInt(syncIdx))
                        putInt("priority", cursor.getInt(priorityIdx))
                        putString("conditionType", cursor.getString(conditionIdx))
                        if (cursor.isNull(speedIdx)) {
                            putNull("speedThreshold")
                        } else {
                            putDouble("speedThreshold", cursor.getFloat(speedIdx).toDouble())
                        }
                        if (cursor.isNull(wifiSsidIdx)) {
                            putNull("wifiSsid")
                        } else {
                            putString("wifiSsid", cursor.getString(wifiSsidIdx))
                        }
                        if (cursor.isNull(btAddressIdx)) {
                            putNull("bluetoothAddress")
                        } else {
                            putString("bluetoothAddress", cursor.getString(btAddressIdx))
                        }
                        if (cursor.isNull(btNameIdx)) {
                            putNull("bluetoothName")
                        } else {
                            putString("bluetoothName", cursor.getString(btNameIdx))
                        }
                        putInt("deactivationDelaySeconds", cursor.getInt(delayIdx))
                        putInt("activationDelaySeconds", cursor.getInt(activationDelayIdx))
                        if (cursor.isNull(accuracyIdx)) {
                            putNull("accuracyThreshold")
                        } else {
                            putDouble("accuracyThreshold", cursor.getFloat(accuracyIdx).toDouble())
                        }
                        putBoolean("enabled", cursor.getInt(enabledIdx) == 1)
                        putDouble("createdAt", cursor.getLong(createdIdx).toDouble())
                    })
                }
            }
        } catch (e: Exception) {
            AppLogger.e(TAG, "Failed to load profiles as array", e)
        }

        return array
    }

    fun insertProfile(
        name: String,
        intervalMs: Long,
        minUpdateDistance: Float,
        syncIntervalSeconds: Int,
        priority: Int,
        conditionType: String,
        speedThreshold: Float?,
        wifiSsid: String?,
        bluetoothAddress: String?,
        bluetoothName: String?,
        deactivationDelaySeconds: Int,
        activationDelaySeconds: Int,
        accuracyThreshold: Float?,
    ): Int {
        dbHelper.requireNotRestoring()
        val values = ContentValues().apply {
            put("name", name)
            put("interval_ms", intervalMs)
            put("min_update_distance", minUpdateDistance)
            put("sync_interval_seconds", syncIntervalSeconds)
            put("priority", priority)
            put("condition_type", conditionType)
            if (speedThreshold != null) put("speed_threshold", speedThreshold) else putNull("speed_threshold")
            if (wifiSsid != null) put("wifi_ssid", wifiSsid) else putNull("wifi_ssid")
            if (bluetoothAddress != null) put("bluetooth_address", bluetoothAddress) else putNull("bluetooth_address")
            if (bluetoothName != null) put("bluetooth_name", bluetoothName) else putNull("bluetooth_name")
            put("deactivation_delay_seconds", deactivationDelaySeconds)
            put("activation_delay_seconds", activationDelaySeconds)
            if (accuracyThreshold != null) put("accuracy_threshold", accuracyThreshold) else putNull("accuracy_threshold")
            put("enabled", 1)
            put("created_at", System.currentTimeMillis() / 1000)
        }

        return dbHelper.writableDatabase
            .insert(DatabaseHelper.TABLE_PROFILES, null, values)
            .toInt()
    }

    /**
     * PATCH-style update: null args leave the column untouched. Returns false if nothing changed.
     * [speedThreshold] is tri-state because null is a valid column value: set [hasSpeedThreshold]
     * false to leave it alone, true+null to clear, true+value to write. [accuracyThreshold] works the same way.
     */
    fun updateProfile(
        id: Int,
        name: String? = null,
        intervalMs: Long? = null,
        minUpdateDistance: Float? = null,
        syncIntervalSeconds: Int? = null,
        priority: Int? = null,
        conditionType: String? = null,
        speedThreshold: Float? = null,
        hasSpeedThreshold: Boolean = false,
        wifiSsid: String? = null,
        hasWifiSsid: Boolean = false,
        bluetoothAddress: String? = null,
        bluetoothName: String? = null,
        hasBluetoothDevice: Boolean = false,
        deactivationDelaySeconds: Int? = null,
        activationDelaySeconds: Int? = null,
        enabled: Boolean? = null,
        accuracyThreshold: Float? = null,
        hasAccuracyThreshold: Boolean = false,
    ): Boolean {
        dbHelper.requireNotRestoring()
        val values = ContentValues().apply {
            name?.let { put("name", it) }
            intervalMs?.let { put("interval_ms", it) }
            minUpdateDistance?.let { put("min_update_distance", it) }
            syncIntervalSeconds?.let { put("sync_interval_seconds", it) }
            priority?.let { put("priority", it) }
            conditionType?.let { put("condition_type", it) }
            if (hasSpeedThreshold) {
                if (speedThreshold != null) put("speed_threshold", speedThreshold) else putNull("speed_threshold")
            }
            if (hasWifiSsid) {
                if (wifiSsid != null) put("wifi_ssid", wifiSsid) else putNull("wifi_ssid")
            }
            if (hasBluetoothDevice) {
                if (bluetoothAddress != null) put("bluetooth_address", bluetoothAddress) else putNull("bluetooth_address")
                if (bluetoothName != null) put("bluetooth_name", bluetoothName) else putNull("bluetooth_name")
            }
            deactivationDelaySeconds?.let { put("deactivation_delay_seconds", it) }
            activationDelaySeconds?.let { put("activation_delay_seconds", it) }
            if (hasAccuracyThreshold) {
                if (accuracyThreshold != null) put("accuracy_threshold", accuracyThreshold) else putNull("accuracy_threshold")
            }
            enabled?.let { put("enabled", if (it) 1 else 0) }
        }

        if (values.size() == 0) return false

        return dbHelper.writableDatabase.update(
            DatabaseHelper.TABLE_PROFILES,
            values,
            "id = ?",
            arrayOf(id.toString())
        ) > 0
    }

    fun deleteProfile(id: Int): Boolean {
        dbHelper.requireNotRestoring()
        return dbHelper.writableDatabase.delete(
            DatabaseHelper.TABLE_PROFILES,
            "id = ?",
            arrayOf(id.toString())
        ) > 0
    }
}
