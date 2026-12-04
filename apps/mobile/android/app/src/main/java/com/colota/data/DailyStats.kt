/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.data

import com.Colota.data.DatabaseHelper.Companion.BOUNDARY_ACTION_SPLIT
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS
import com.Colota.util.AppLogger
import com.Colota.util.geo.haversineDistance

private const val TAG = "LocationDB"
private const val TRIP_GAP_SECONDS = 900L // 15 min, as segmentTrips in packages/shared/src/trips.ts
private const val MIN_TRIP_EXTENT_METERS = 100.0 // bbox diagonal, as segmentTrips; fixtures/trips pins both

// Has to fit one CursorWindow (2 MB): Android runs the query again from its first row for every further window.
private const val ROWS_PER_QUERY = 5_000

/** Per-day stats for a date range from one pass; distance and trips come from the same rows. */
fun DatabaseHelper.getDailyStats(
    startTimestamp: Long,
    endTimestamp: Long,
    rowsPerQuery: Int = ROWS_PER_QUERY
): List<Map<String, Any>> {
    // Outside the try below: an unreadable override table falls back to automatic segmentation, not an empty month.
    val overrides = try {
        getBoundaryOverrides().associate { (before, after, action) -> (before to after) to action }
    } catch (e: Exception) {
        AppLogger.e(TAG, "Error loading trip boundary overrides", e)
        emptyMap()
    }
    // Keyed by day: a clock set back across midnight returns to the day before.
    val days = sortedMapOf<String, DayStats>()
    var lastTs = startTimestamp
    var lastId = -1L
    try {
        do {
            var rows = 0
            readableDatabase.rawQuery(
                """
                SELECT
                    strftime('%Y-%m-%d', timestamp, 'unixepoch', 'localtime') as day,
                    latitude, longitude, timestamp, id
                FROM $TABLE_LOCATIONS
                WHERE timestamp >= ? AND timestamp <= ? AND (timestamp > ? OR id > ?)
                ORDER BY timestamp ASC, id ASC
                LIMIT ?
                """.trimIndent(),
                arrayOf(
                    lastTs.toString(), endTimestamp.toString(), lastTs.toString(), lastId.toString(),
                    rowsPerQuery.toString()
                )
            ).use { cursor ->
                while (cursor.moveToNext()) {
                    rows++
                    lastTs = cursor.getLong(3)
                    lastId = cursor.getLong(4)
                    days.getOrPut(cursor.getString(0)) { DayStats(overrides) }
                        .add(cursor.getDouble(1), cursor.getDouble(2), lastTs)
                }
            }
        } while (rows == rowsPerQuery)
    } catch (e: Exception) {
        AppLogger.e(TAG, "Error getting daily stats", e)
        return emptyList()
    }
    return days.map { (day, stats) -> stats.toMap(day) }
}

private class DayStats(private val overrides: Map<Pair<Long, Long>, Int>) {
    private var count = 0
    private var startTime = 0L
    private var distance = 0.0
    private var tripCount = 0
    private var prevLat = 0.0
    private var prevLon = 0.0
    private var prevTs = 0L

    // Distance is buffered until the segment qualifies as a trip
    private var segMinLat = 0.0
    private var segMaxLat = 0.0
    private var segMinLon = 0.0
    private var segMaxLon = 0.0
    private var segDistance = 0.0
    private var segCounted = false
    private var segForced = false
    private var segPoints = 0

    fun add(lat: Double, lon: Double, ts: Long) {
        if (count == 0) {
            startTime = ts
            startSegment(lat, lon)
        } else {
            extend(lat, lon, ts)
        }
        count++
        prevLat = lat
        prevLon = lon
        prevTs = ts
    }

    fun toMap(day: String): Map<String, Any> = mapOf(
        "day" to day,
        "count" to count,
        "startTime" to startTime,
        "endTime" to prevTs,
        "distanceMeters" to distance,
        "tripCount" to tripCount
    )

    private fun extend(lat: Double, lon: Double, ts: Long) {
        val override = overrides[prevTs to ts]
        val forcedSplit = override == BOUNDARY_ACTION_SPLIT
        if (forcedSplit || (override == null && ts - prevTs >= TRIP_GAP_SECONDS)) {
            // The segment before a manual split skips the extent filter; a lone point is still no trip.
            if (forcedSplit && !segCounted && segPoints >= 2) countSegment()
            startSegment(lat, lon, forcedSplit)
            return
        }
        segPoints++
        segDistance += haversineDistance(prevLat, prevLon, lat, lon)
        if (lat < segMinLat) segMinLat = lat
        if (lat > segMaxLat) segMaxLat = lat
        if (lon < segMinLon) segMinLon = lon
        if (lon > segMaxLon) segMaxLon = lon
        // A forced segment counts on its second point, so a split left dangling by a delete is no trip.
        if (!segCounted &&
            (segForced || haversineDistance(segMinLat, segMinLon, segMaxLat, segMaxLon) >= MIN_TRIP_EXTENT_METERS)
        ) {
            countSegment()
        }
        if (segCounted) {
            distance += segDistance
            segDistance = 0.0
        }
    }

    private fun countSegment() {
        tripCount++
        segCounted = true
        distance += segDistance
        segDistance = 0.0
    }

    private fun startSegment(lat: Double, lon: Double, forced: Boolean = false) {
        segMinLat = lat
        segMaxLat = lat
        segMinLon = lon
        segMaxLon = lon
        segDistance = 0.0
        segCounted = false
        segForced = forced
        segPoints = 1
    }
}
