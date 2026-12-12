package com.Colota.colotaserver.blocks

import com.Colota.colotaserver.format.BlockHeader
import com.Colota.colotaserver.format.BlockPoint
import com.Colota.colotaserver.format.TripEdit
import com.Colota.data.DatabaseHelper
import com.Colota.util.geo.haversineDistance
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate

/** A year in the browser reads a day from its summary alone, so the summary must stand for the whole day. */
class DaySummaryTest {

    private val day = LocalDate.of(2026, 7, 1).toEpochDay().toInt()

    private fun walk(zone: String) = (0..240).map { i ->
        BlockPoint(78_600 + i * 5, 525_200_000 + i * 50, 134_050_000, 5, 40, 140, 0, 80, 2, zone, null, upload = i + 1)
    }

    @Test
    fun `a walk over local midnight keeps a point on each side, so each date in the browser gets its part`() {
        // 21:50 to 22:10 UTC is 23:50 to 00:10 in Berlin in summer; local midnight is 79,200 seconds into the UTC day.
        val berlin = DaySummary.of(day, walk("Europe/Berlin"), emptyList()).points.map { it.time }
        val utc = DaySummary.of(day, walk("UTC"), emptyList()).points.map { it.time }

        assertEquals(listOf(78_600, 79_195, 79_200, 79_800), berlin)
        assertEquals("one piece keeps a point before 15 minutes run out", listOf(78_600, 79_495, 79_800), utc)
    }

    @Test
    fun `a split edit cuts the summary where the trip rule starts a trip, so a year shows the same trips`() {
        val split = TripEdit(gap = 5, action = DatabaseHelper.BOUNDARY_ACTION_SPLIT)
        val points = walk("UTC").toMutableList().apply { this[120] = this[120].copy(edit = split) }

        val kept = DaySummary.of(day, points, emptyList()).points

        assertEquals(listOf(78_600, 79_195, 79_200, 79_800), kept.map { it.time })
        assertEquals(listOf(null, null, split, null), kept.map { it.edit })
    }

    @Test
    fun `the counts add up to the day's points and the paths to its distance`() {
        val points = walk("Europe/Berlin")
        val summary = DaySummary.of(day, points, listOf("earlier"))
        val (counts, paths) = summary.extra
        val distance = points.zipWithNext { a, b ->
            haversineDistance(a.lat / 1e7, a.lon / 1e7, b.lat / 1e7, b.lon / 1e7)
        }.sum()

        assertEquals(points.size, counts.sum())
        assertEquals(distance, paths.sum() / 100.0, 0.01 * paths.size)
        assertEquals(listOf(BlockHeader.SUMMARY, 1, Int.MAX_VALUE), listOf(summary.kind, summary.first, summary.last))
        assertEquals(listOf("earlier"), summary.replaces)
    }
}
