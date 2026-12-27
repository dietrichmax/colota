/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.service

import android.location.Location
import com.Colota.data.DatabaseHelper
import com.Colota.data.GeofenceHelper
import com.Colota.data.SettingsKeys
import com.Colota.util.AppLogger
import com.Colota.util.geo.haversineDistance
import org.json.JSONObject

/**
 * Which enabled geofences the device is in, for reporting only: pausing is decided by
 * [GeofenceHelper.getPauseZone] and never reads this.
 *
 * Enter is the first fix within the radius. Leave is a [GeofenceDeparture], dated by its first fix.
 * A geofence with no known state is seeded silently, so turning the report on or adding a zone
 * where the device already is sends no enter.
 */
class GeofenceTransitions(
    private val geofenceHelper: GeofenceHelper,
    private val dbHelper: DatabaseHelper,
) {
    enum class Event(val wireName: String) { ENTER("enter"), LEAVE("leave") }

    data class Transition(val region: GeofenceHelper.Region, val event: Event, val location: Location)

    /** Names of the geofences the device is in, in id order. Read from any thread. */
    @Volatile var insideNames: List<String> = emptyList()
        private set

    private var state: Map<Int, Boolean> = emptyMap()
    private val departures = mutableMapOf<Int, GeofenceDeparture>()

    /** Loads the saved state, so points recorded before the next fix carry the right names. */
    fun restore() {
        state = loadState()
        val regions = geofenceHelper.getEnabledRegions() ?: return
        insideNames = regions.filter { state[it.id] == true }.map { it.name }
    }

    /** Forgets every geofence, so the next evaluation seeds without events. */
    fun clear() {
        departures.clear()
        state = emptyMap()
        insideNames = emptyList()
        if (!dbHelper.getSetting(SettingsKeys.GEOFENCE_STATE).isNullOrEmpty()) {
            dbHelper.saveSetting(SettingsKeys.GEOFENCE_STATE, "")
        }
    }

    /** Names of the enabled geofences whose radius holds a point the service placed itself, such as a zone centre. */
    fun namesAt(lat: Double, lon: Double): List<String> =
        geofenceHelper.getEnabledRegions()
            ?.filter { haversineDistance(lat, lon, it.lat, it.lon) <= it.radius }
            ?.map { it.name }
            ?: insideNames

    fun evaluate(location: Location): List<Transition> {
        val regions = geofenceHelper.getEnabledRegions() ?: return emptyList()
        val next = mutableMapOf<Int, Boolean>()
        val transitions = mutableListOf<Transition>()

        for (region in regions) {
            val within = haversineDistance(location.latitude, location.longitude, region.lat, region.lon) <= region.radius
            when (state[region.id]) {
                null -> next[region.id] = within
                false -> {
                    next[region.id] = within
                    if (within) transitions.add(Transition(region, Event.ENTER, location))
                }
                true -> {
                    val leftAt = departures.getOrPut(region.id) { GeofenceDeparture() }
                        .evaluate(location, region.lat, region.lon, region.radius)
                    next[region.id] = leftAt == null
                    if (leftAt != null) {
                        departures.remove(region.id)
                        transitions.add(Transition(region, Event.LEAVE, leftAt))
                    }
                }
            }
        }
        departures.keys.retainAll(next.keys)

        if (next != state) saveState(next)
        state = next
        insideNames = regions.filter { next[it.id] == true }.map { it.name }
        transitions.forEach { AppLogger.d(TAG, "Geofence ${it.event.wireName}: #${it.region.id}") }
        return transitions
    }

    private fun loadState(): Map<Int, Boolean> {
        val raw = dbHelper.getSetting(SettingsKeys.GEOFENCE_STATE)
        if (raw.isNullOrEmpty()) return emptyMap()
        return try {
            val json = JSONObject(raw)
            json.keys().asSequence().associate { it.toInt() to json.getBoolean(it) }
        } catch (e: Exception) {
            AppLogger.e(TAG, "Unreadable geofence state, seeding again", e)
            emptyMap()
        }
    }

    private fun saveState(next: Map<Int, Boolean>) {
        val json = JSONObject()
        next.forEach { (id, inside) -> json.put(id.toString(), inside) }
        dbHelper.saveSetting(SettingsKeys.GEOFENCE_STATE, json.toString())
    }

    companion object {
        private const val TAG = "GeofenceTransitions"
    }
}
