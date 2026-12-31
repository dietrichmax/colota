/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.service

import android.location.Location
import com.Colota.bridge.LocationServiceModule
import com.Colota.data.DatabaseHelper
import com.Colota.data.GeofenceHelper
import com.Colota.data.SettingsKeys
import com.Colota.sync.PayloadBuilder
import com.Colota.sync.SyncManager
import org.json.JSONObject

/** Saves the points the tracking service records and hands them to [SyncManager]. */
class FixRecorder(
    private val dbHelper: DatabaseHelper,
    private val syncManager: SyncManager,
    private val geofenceTransitions: GeofenceTransitions,
    private val config: () -> ServiceConfig,
) {
    suspend fun saveFix(fix: Location, battery: Int, batteryStatus: Int, inRegions: List<String>) {
        val locationId = store(fix, battery, batteryStatus)
        syncManager.queueAndSend(locationId, payloadOf(fix, battery, batteryStatus, inRegions))
    }

    /**
     * The centre of [zone] while the phone rests in it. The send skips the sync interval: on Power Saver
     * a queued stay reaches the endpoint 15 minutes after the user got home.
     */
    suspend fun saveHeartbeat(zone: GeofenceHelper.Geofence, battery: Int, batteryStatus: Int) {
        val timeMs = System.currentTimeMillis()
        val locationId = saveCentre(zone, timeMs, speedAndBearing = 0.0, battery, batteryStatus)

        // Emit before the send: an instant-mode send blocks on the network, and the map
        // should not wait out a timeout to show a point that is already saved.
        val centre = centreOf(zone, timeMs)
        LocationServiceModule.sendLocationEvent(centre, battery, batteryStatus)

        dbHelper.saveSetting(SettingsKeys.HEARTBEAT_LAST_AT, timeMs.toString())

        syncManager.queueAndSend(locationId, payloadAt(centre, battery, batteryStatus), bypassInterval = true)
    }

    /**
     * The centre of [zone] as the start of the trip that leaves it, then the [fixes] that ended the pause. The centre
     * is not a position of the phone, so the map gets no event for it. All are saved before the first send: an
     * unreachable server would hold up the rest, and they would be lost if the app is killed meanwhile.
     * A zone over [MAX_CENTRE_RADIUS] m saves no centre: the way from there to its edge would count as travelled.
     */
    suspend fun saveDeparture(
        zone: GeofenceHelper.Geofence, anchorTimeMs: Long, fixes: List<Location>, battery: Int, batteryStatus: Int
    ) {
        val saved = buildList {
            if (zone.radius <= MAX_CENTRE_RADIUS) {
                add(saveCentre(zone, anchorTimeMs, speedAndBearing = null, battery, batteryStatus) to centreOf(zone, anchorTimeMs))
            }
            fixes.forEach { add(store(it, battery, batteryStatus) to it) }
        }
        syncManager.queueAndSendAll(saved.map { (id, point) -> id to payloadAt(point, battery, batteryStatus) })
    }

    /**
     * Runs [savePoints], with or without events, and sends the events after it. A leave is dated by the first fix
     * outside, so it carries no inregions.
     */
    suspend fun sendTransitions(
        transitions: List<GeofenceTransitions.Transition>,
        fix: Location,
        inRegions: List<String>,
        battery: Int,
        batteryStatus: Int,
        savePoints: suspend () -> Unit = {},
    ) {
        if (transitions.isEmpty() || !config().reportsTransitions) return savePoints()
        val payloads = transitions.map { transition ->
            val names = if (transition.location === fix) inRegions else emptyList()
            val point = payloadOf(transition.location, battery, batteryStatus, names)
            PayloadBuilder.buildTransitionPayload(point, transition.event.wireName, transition.region.name, transition.region.createdAt)
        }
        syncManager.queueTransitions(payloads, savePoints)
    }

    private fun store(fix: Location, battery: Int, batteryStatus: Int): Long {
        val locationId = dbHelper.saveLocation(
            latitude = fix.latitude,
            longitude = fix.longitude,
            accuracy = fix.accuracy.toDouble(),
            altitude = if (fix.hasAltitude()) fix.altitude.toInt() else null,
            speed = if (fix.hasSpeed()) fix.speed.toDouble() else null,
            bearing = if (fix.hasBearing()) fix.bearing.toDouble() else 0.0,
            battery = battery,
            battery_status = batteryStatus,
            timestamp = fix.time / 1000
        )

        LocationServiceModule.sendLocationEvent(fix, battery, batteryStatus)
        return locationId
    }

    private fun saveCentre(
        zone: GeofenceHelper.Geofence, timeMs: Long, speedAndBearing: Double?, battery: Int, batteryStatus: Int
    ): Long = dbHelper.saveLocation(
        latitude = zone.lat,
        longitude = zone.lon,
        accuracy = 0.0,
        altitude = null,
        speed = speedAndBearing,
        bearing = speedAndBearing,
        battery = battery,
        battery_status = batteryStatus,
        timestamp = timeMs / 1000
    )

    /** The payload of a point the geofence report did not place, with the names at its position. */
    private fun payloadAt(point: Location, battery: Int, batteryStatus: Int): JSONObject {
        val names = if (config().reportsGeofences) geofenceTransitions.namesAt(point.latitude, point.longitude) else emptyList()
        return payloadOf(point, battery, batteryStatus, names)
    }

    private fun payloadOf(location: Location, battery: Int, batteryStatus: Int, inRegions: List<String>) = config().let {
        PayloadBuilder.buildLocationPayload(
            location, location.time / 1000, battery, batteryStatus, it.payloadFieldMap, it.payloadCustomFields, it.apiFormat, inRegions
        )
    }

    private fun centreOf(zone: GeofenceHelper.Geofence, timeMs: Long) = Location("geofence").apply {
        latitude = zone.lat
        longitude = zone.lon
        accuracy = 0f
        time = timeMs
    }

    companion object {
        /** `GeofenceEditorScreen` has the same limit for its hint. */
        private const val MAX_CENTRE_RADIUS = 1000.0
    }
}
