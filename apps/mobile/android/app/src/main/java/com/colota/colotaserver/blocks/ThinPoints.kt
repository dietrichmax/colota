/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.blocks

import com.Colota.util.geo.haversineDistance
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToLong

/**
 * Which points of a UTC day a summary block keeps: `thinPoints` in `apps/server/web/src/history/thin.ts` written
 * again, and `fixtures/thin` pins both. Pieces end at every gap of the trip rule, every change of local date and
 * before every point a split edit starts a trip at; a piece keeps its first and last point, its northern, southern,
 * eastern and western edge, the points Douglas-Peucker needs for [TOLERANCE_METERS] and enough points that no two
 * kept ones lie a gap apart.
 */
internal object ThinPoints {

    const val TOLERANCE_METERS = 25.0
    // DEFAULT_GAP_SECONDS of the trip rule in packages/shared/src/trips.ts.
    private const val GAP_SECONDS = 900L
    private const val METERS_PER_DEGREE = 6_371_000 * PI / 180

    class Point(val latitude: Double, val longitude: Double, val timestamp: Long)

    /**
     * A kept point: its index, how many points it stands for (itself and the dropped ones before it) and the length
     * in centimetres of the path from the kept point before it through the dropped ones, 0 for the first.
     */
    data class Kept(val index: Int, val count: Int, val path: Int)

    /**
     * Thins [points] sorted by time; [dateOf] names the local date of the point at an index and [splitBefore] whether a
     * split edit starts a trip at it.
     */
    fun thin(points: List<Point>, dateOf: (Int) -> Any, splitBefore: (Int) -> Boolean = { false }): List<Kept> {
        val keep = HashSet<Int>()
        var start = 0
        for (i in 1..points.size) {
            val same = i < points.size && points[i].timestamp - points[i - 1].timestamp < GAP_SECONDS &&
                dateOf(i) == dateOf(i - 1) && !splitBefore(i)
            if (same) continue
            piece(points, start, i - 1, keep)
            start = i
        }
        val kept = mutableListOf<Kept>()
        var path = 0.0
        var count = 0
        for (i in points.indices) {
            if (i > 0) {
                val (a, b) = points[i - 1] to points[i]
                path += haversineDistance(a.latitude, a.longitude, b.latitude, b.longitude)
            }
            count++
            if (i !in keep) continue
            val centimetres = if (kept.isEmpty()) 0 else minOf((path * 100).roundToLong(), Int.MAX_VALUE.toLong()).toInt()
            kept += Kept(i, count, centimetres)
            path = 0.0
            count = 0
        }
        return kept
    }

    private fun piece(points: List<Point>, first: Int, last: Int, keep: MutableSet<Int>) {
        val piece = sortedSetOf(first, last)
        var (north, south, east, west) = listOf(first, first, first, first)
        for (i in first..last) {
            if (points[i].latitude > points[north].latitude) north = i
            if (points[i].latitude < points[south].latitude) south = i
            if (points[i].longitude > points[east].longitude) east = i
            if (points[i].longitude < points[west].longitude) west = i
        }
        piece += listOf(north, south, east, west)
        simplify(points, first, last, piece)
        val sorted = piece.toList()
        for (k in 1 until sorted.size) {
            var from = sorted[k - 1]
            while (points[sorted[k]].timestamp - points[from].timestamp >= GAP_SECONDS) {
                var next = from + 1
                while (points[next + 1].timestamp - points[from].timestamp < GAP_SECONDS) next++
                piece += next
                from = next
            }
        }
        keep += piece
    }

    /** Douglas-Peucker without recursion, so a long day can't overflow the stack. */
    private fun simplify(points: List<Point>, first: Int, last: Int, keep: MutableSet<Int>) {
        val spans = ArrayDeque(listOf(first to last))
        while (spans.isNotEmpty()) {
            val (from, to) = spans.removeLast()
            var farthest = -1
            var distance = TOLERANCE_METERS
            for (i in from + 1 until to) {
                val away = offLine(points[i], points[from], points[to])
                if (away > distance) {
                    farthest = i
                    distance = away
                }
            }
            if (farthest < 0) continue
            keep += farthest
            spans.addLast(from to farthest)
            spans.addLast(farthest to to)
        }
    }

    /** How far [point] lies from the segment from [a] to [b], in metres, on a plane around [a]. */
    private fun offLine(point: Point, a: Point, b: Point): Double {
        val scale = cos(a.latitude * PI / 180)
        fun x(p: Point) = (p.longitude - a.longitude) * scale * METERS_PER_DEGREE
        fun y(p: Point) = (p.latitude - a.latitude) * METERS_PER_DEGREE
        val (px, py, bx, by) = listOf(x(point), y(point), x(b), y(b))
        val length = bx * bx + by * by
        val t = if (length != 0.0) ((px * bx + py * by) / length).coerceIn(0.0, 1.0) else 0.0
        return hypot(px - t * bx, py - t * by)
    }
}
