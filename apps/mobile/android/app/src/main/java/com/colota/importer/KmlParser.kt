/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import android.util.Xml
import org.xmlpull.v1.XmlPullParser
import java.io.InputStream
import java.util.concurrent.atomic.AtomicBoolean

/** Streaming KML parser: Placemark Points timed by a TimeStamp or `ExtendedData`, and `gx:Track`, also inside
 *  `gx:MultiTrack`. A LineString has no per-vertex times, so it is never imported. */
object KmlParser {

    fun read(
        input: InputStream,
        cancelled: AtomicBoolean,
        nowSec: Long,
        out: (ImportRow) -> Unit,
    ): Int {
        var invalid = 0
        var kept = 0
        var untimedVertices = 0

        val parser = Xml.newPullParser().apply {
            setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, true)
            setInput(input, null)
        }

        var event = parser.eventType
        while (event != XmlPullParser.END_DOCUMENT) {
            if (cancelled.get()) throw InterruptedException("Import cancelled")
            if (event == XmlPullParser.START_TAG && parser.name == "Placemark") {
                val placemark = readPlacemark(parser, cancelled, nowSec)
                placemark.rows.forEach(out)
                kept += placemark.rows.size
                invalid += placemark.invalid
                untimedVertices += placemark.untimedVertices
            }
            event = parser.next()
        }

        // A LineString beside timed points is the same track drawn again, so its vertices lose nothing.
        return invalid + if (kept == 0) untimedVertices else 0
    }

    private class Placemark(val rows: List<ImportRow>, val invalid: Int, val untimedVertices: Int)

    private fun readPlacemark(parser: XmlPullParser, cancelled: AtomicBoolean, nowSec: Long): Placemark {
        val rows = ArrayList<ImportRow>()
        var invalid = 0
        var pointCoord: Pair<Double, Double>? = null
        var pointAltitude: Int? = null
        var lineCoords: List<Triple<Double, Double, Int?>>? = null
        var ts: Long? = null
        var data: Map<String, String> = emptyMap()

        var event = parser.next()
        while (!(event == XmlPullParser.END_TAG && parser.name == "Placemark")) {
            if (event == XmlPullParser.START_TAG) {
                when (parser.name) {
                    "Point" -> {
                        val parsed = readGeometryCoordinates(parser, "Point")
                        if (parsed.isNotEmpty()) {
                            pointCoord = parsed[0].first to parsed[0].second
                            pointAltitude = parsed[0].third
                        }
                    }
                    "LineString" -> {
                        lineCoords = readGeometryCoordinates(parser, "LineString")
                    }
                    "TimeStamp" -> ts = readTimeStampWhen(parser)
                    "TimeSpan" -> ts = ts ?: readTimeSpanBegin(parser)
                    "Track" -> {
                        val (added, badRows) = KmlTrack.read(parser, cancelled, nowSec)
                        rows.addAll(added)
                        invalid += badRows
                    }
                    "MultiTrack" -> Unit
                    "ExtendedData" -> data = KmlExtendedData.read(parser)
                    else -> parser.skipElement()
                }
            }
            event = parser.next()
        }

        fun named(aliases: Set<String>): String? = aliases.firstNotNullOfOrNull { data[it] }
        if (pointCoord != null) {
            val tsVal = ts
                ?: NamedFields.EPOCH_TIME.firstNotNullOfOrNull { data[it]?.let(NamedFields::epochOrTextSeconds) }
                ?: NamedFields.TEXT_TIME.firstNotNullOfOrNull { data[it]?.let(NamedFields::textSeconds) }
            if (tsVal == null) {
                invalid++
            } else if (isValidLocation(pointCoord.first, pointCoord.second, tsVal, nowSec)) {
                rows.add(
                    ImportRow(
                        timestamp = tsVal,
                        latitude = pointCoord.first,
                        longitude = pointCoord.second,
                        accuracy = named(NamedFields.ACCURACY)?.toFiniteDoubleOrNull()?.toInt(),
                        // LIBKML writes 0 into a point's coordinates when it has no altitude.
                        altitude = named(NamedFields.ALTITUDE)?.toFiniteDoubleOrNull()?.toInt() ?: pointAltitude,
                        speed = named(NamedFields.SPEED)?.toFiniteDoubleOrNull()?.toInt(),
                        bearing = named(NamedFields.BEARING)?.toFiniteDoubleOrNull(),
                        battery = named(NamedFields.BATTERY)?.toFiniteDoubleOrNull()?.toInt(),
                    )
                )
            } else {
                invalid++
            }
        }
        val untimed = if (pointCoord == null) lineCoords?.size ?: 0 else 0
        return Placemark(rows, invalid, untimed)
    }

    // KML coordinates are `lon,lat[,alt]` tuples - lon first, opposite of the usual order.
    private fun readGeometryCoordinates(
        parser: XmlPullParser,
        containerName: String,
    ): List<Triple<Double, Double, Int?>> {
        val result = ArrayList<Triple<Double, Double, Int?>>()
        var event = parser.next()
        while (!(event == XmlPullParser.END_TAG && parser.name == containerName)) {
            if (event == XmlPullParser.START_TAG) {
                if (parser.name == "coordinates") {
                    val text = parser.readTextOrNull()
                    if (text != null) {
                        result.addAll(parseCoordinatesText(text))
                    }
                } else {
                    parser.skipElement()
                }
            }
            event = parser.next()
        }
        return result
    }

    internal fun parseCoordinatesText(text: String): List<Triple<Double, Double, Int?>> {
        return text.trim().split(Regex("\\s+")).mapNotNull { tuple ->
            val parts = tuple.split(",")
            if (parts.size < 2) return@mapNotNull null
            val lon = parts[0].trim().toDoubleOrNull() ?: return@mapNotNull null
            val lat = parts[1].trim().toDoubleOrNull() ?: return@mapNotNull null
            val alt = if (parts.size >= 3) parts[2].trim().toFiniteDoubleOrNull()?.toInt() else null
            Triple(lat, lon, alt)
        }
    }

    private fun readTimeStampWhen(parser: XmlPullParser): Long? {
        var ts: Long? = null
        var event = parser.next()
        while (!(event == XmlPullParser.END_TAG && parser.name == "TimeStamp")) {
            if (event == XmlPullParser.START_TAG) {
                if (parser.name == "when") {
                    val text = parser.readTextOrNull()
                    if (text != null) ts = parseIso8601Seconds(text)
                } else {
                    parser.skipElement()
                }
            }
            event = parser.next()
        }
        return ts
    }

    private fun readTimeSpanBegin(parser: XmlPullParser): Long? {
        var ts: Long? = null
        var event = parser.next()
        while (!(event == XmlPullParser.END_TAG && parser.name == "TimeSpan")) {
            if (event == XmlPullParser.START_TAG) {
                if (parser.name == "begin" && ts == null) {
                    val text = parser.readTextOrNull()
                    if (text != null) ts = parseIso8601Seconds(text)
                } else {
                    parser.skipElement()
                }
            }
            event = parser.next()
        }
        return ts
    }
}
