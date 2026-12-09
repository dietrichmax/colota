/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import org.xmlpull.v1.XmlPullParser
import java.util.concurrent.atomic.AtomicBoolean

/** A `gx:Track`: its `when` and `gx:coord` elements pair up by position, grouped or interleaved. */
internal object KmlTrack {

    private val SPACES = Regex("\\s+")

    fun read(parser: XmlPullParser, cancelled: AtomicBoolean, nowSec: Long): Pair<List<ImportRow>, Int> {
        val times = ArrayList<Long?>()
        val coords = ArrayList<Triple<Double, Double, Int?>?>()
        var event = parser.next()
        while (!(event == XmlPullParser.END_TAG && parser.name == "Track")) {
            if (event == XmlPullParser.START_TAG) {
                if (cancelled.get()) throw InterruptedException("Import cancelled")
                when (parser.name) {
                    "when" -> times.add(parser.readTextOrNull()?.let(::parseIso8601Seconds))
                    "coord" -> coords.add(parser.readTextOrNull()?.let(::parseCoord))
                    else -> parser.skipElement()
                }
            }
            event = parser.next()
        }

        val rows = ArrayList<ImportRow>()
        for (i in 0 until minOf(times.size, coords.size)) {
            val ts = times[i] ?: continue
            val (lat, lon, alt) = coords[i] ?: continue
            if (!isValidLocation(lat, lon, ts, nowSec)) continue
            rows.add(
                ImportRow(
                    timestamp = ts,
                    latitude = lat,
                    longitude = lon,
                    accuracy = null,
                    altitude = alt,
                    speed = null,
                    bearing = null,
                    battery = null,
                )
            )
        }
        return rows to maxOf(times.size, coords.size) - rows.size
    }

    // `lon lat [alt]`, separated by spaces, unlike the commas of `coordinates`.
    private fun parseCoord(text: String): Triple<Double, Double, Int?>? {
        val parts = text.split(SPACES)
        if (parts.size < 2) return null
        val lon = parts[0].toDoubleOrNull() ?: return null
        val lat = parts[1].toDoubleOrNull() ?: return null
        val alt = parts.getOrNull(2)?.toFiniteDoubleOrNull()?.toInt()
        return Triple(lat, lon, alt)
    }
}
