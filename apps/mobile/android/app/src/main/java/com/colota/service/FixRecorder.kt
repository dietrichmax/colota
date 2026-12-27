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

/** Saves the points the tracking service records and hands them to [SyncManager]. */
class FixRecorder(
    private val dbHelper: DatabaseHelper,
    private val syncManager: SyncManager,
    private val geofenceTransitions: GeofenceTransitions,
    private val config: () -> ServiceConfig,
) {
    /** A null [inRegions] is a fix the geofence report did not place: it gets the names at its position. */
    suspend fun saveFix(fix: Location, battery: Int, batteryStatus: Int, inRegions: List<String>?) {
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

        send(locationId, fix, battery, batteryStatus, inRegions ?: namesAt(fix.latitude, fix.longitude))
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

        send(locationId, centre, battery, batteryStatus, namesAt(zone.lat, zone.lon), bypassInterval = true)
    }

    /** The centre of [zone] as the start of the trip that leaves it. Not a position of the phone, so the map gets no event. */
    suspend fun saveAnchor(zone: GeofenceHelper.Geofence, timeMs: Long, battery: Int, batteryStatus: Int) {
        val locationId = saveCentre(zone, timeMs, speedAndBearing = null, battery, batteryStatus)
        send(locationId, centreOf(zone, timeMs), battery, batteryStatus, namesAt(zone.lat, zone.lon))
    }

    /** A leave is dated by the first fix outside, so it carries no inregions. */
    suspend fun sendTransitions(
        transitions: List<GeofenceTransitions.Transition>,
        fix: Location,
        inRegions: List<String>,
        battery: Int,
        batteryStatus: Int,
    ) {
        if (transitions.isEmpty() || !config().reportsTransitions) return
        val payloads = transitions.map { transition ->
            val names = if (transition.location === fix) inRegions else emptyList()
            val point = payloadOf(transition.location, battery, batteryStatus, names)
            PayloadBuilder.buildTransitionPayload(point, transition.event.wireName, transition.region.name, transition.region.createdAt)
        }
        syncManager.queueTransitions(payloads)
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

    private suspend fun send(
        locationId: Long, location: Location, battery: Int, batteryStatus: Int, inRegions: List<String>, bypassInterval: Boolean = false
    ) = syncManager.queueAndSend(locationId, payloadOf(location, battery, batteryStatus, inRegions), bypassInterval)

    private fun payloadOf(location: Location, battery: Int, batteryStatus: Int, inRegions: List<String>) = config().let {
        PayloadBuilder.buildLocationPayload(
            location, location.time / 1000, battery, batteryStatus, it.payloadFieldMap, it.payloadCustomFields, it.apiFormat, inRegions
        )
    }

    private fun namesAt(lat: Double, lon: Double): List<String> =
        if (config().reportsGeofences) geofenceTransitions.namesAt(lat, lon) else emptyList()

    private fun centreOf(zone: GeofenceHelper.Geofence, timeMs: Long) = Location("geofence").apply {
        latitude = zone.lat
        longitude = zone.lon
        accuracy = 0f
        time = timeMs
    }
}
