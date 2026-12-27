/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.service

import android.location.Location
import com.Colota.util.geo.fixGapMs
import com.Colota.util.geo.haversineDistance

/** Leaving a geofence takes two fixes in a row further out than radius + accuracy, so one wild fix is no departure. */
class GeofenceDeparture {
    /** The first fix outside, until the next one confirms it or is back inside. Read from any thread. */
    @Volatile var firstOutside: Location? = null
        private set

    /** The first fix outside once [location] confirms the departure, else null. */
    fun evaluate(location: Location, lat: Double, lon: Double, radius: Double): Location? {
        if (haversineDistance(location.latitude, location.longitude, lat, lon) <= radius + location.accuracy) {
            reset()
            return null
        }
        val first = firstOutside
        if (first == null) firstOutside = location
        // The stream and a probe can deliver the same fix, and some chips replay one with a new time
        return first?.takeIf { fixGapMs(it, location) != 0L }
    }

    fun reset() {
        firstOutside = null
    }
}
