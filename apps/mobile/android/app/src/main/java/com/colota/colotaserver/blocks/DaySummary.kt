/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.blocks

import com.Colota.colotaserver.blocks.DayBlocks.SECONDS_PER_DAY
import com.Colota.colotaserver.format.BlockHeader.Companion.SUMMARY
import com.Colota.colotaserver.format.BlockPoint
import com.Colota.colotaserver.trash.TrashedPoints
import com.Colota.data.DatabaseHelper.Companion.BOUNDARY_ACTION_SPLIT
import java.time.Instant
import java.time.ZoneId

/**
 * The summary block of a UTC day, so a year in the browser opens a few hundred points a day instead of thousands: the
 * points [ThinPoints] keeps, each with how many points it stands for and the path to it from the kept point before.
 */
internal object DaySummary {

    /** The summary of [points], the day's points in time order, replacing [replaces], the day's earlier summary. */
    fun of(day: Int, points: List<BlockPoint>, replaces: List<String>): NextBlock {
        val zones = HashMap<String, ZoneId>()
        val dates = points.map { point ->
            val zone = zones.getOrPut(point.zone) { TrashedPoints.zoneOf(point.zone) }
            Instant.ofEpochSecond(day * SECONDS_PER_DAY + point.time).atZone(zone).toLocalDate()
        }
        val track = points.map {
            ThinPoints.Point(it.lat / PointRows.DEGREES, it.lon / PointRows.DEGREES, day * SECONDS_PER_DAY + it.time)
        }
        val kept = ThinPoints.thin(track, { dates[it] }) { i ->
            val edit = points[i].edit
            edit?.action == BOUNDARY_ACTION_SPLIT && points[i].time - edit.gap == points[i - 1].time
        }
        val columns = listOf(kept.map { it.count }.toIntArray(), kept.map { it.path }.toIntArray())
        return NextBlock(SUMMARY, kept.map { points[it.index] }, replaces, columns)
    }
}
