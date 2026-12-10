/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import android.util.JsonReader
import android.util.JsonToken
import java.io.InputStream
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Streaming GeoJSON parser over a FeatureCollection. Other geometries are counted invalid and skipped.
 *
 * Two shapes are read, and both are permanent:
 *  - Point with scalar properties, which is what every tool writes and what Colota now exports.
 *  - MultiPoint with parallel-array properties, index-aligned to the coordinates. Only Colota ever
 *    wrote that, in 1.12.0 through 1.16.0, and the docs of the day called GeoJSON the format to back
 *    up with. Such a file can be the last copy of data since deleted from the device, so this reader
 *    does not get removed. It costs one branch: a scalar becomes a single-element list, so both
 *    shapes run through the same zip-by-index loop below.
 */
object GeoJsonParser {

    fun read(
        input: InputStream,
        cancelled: AtomicBoolean,
        nowSec: Long,
        out: (ImportRow) -> Unit,
    ): Int {
        var invalid = 0

        JsonReader(input.reader(Charsets.UTF_8)).use { reader ->
            reader.beginObject()
            while (reader.hasNext()) {
                if (cancelled.get()) throw InterruptedException("Import cancelled")
                when (reader.nextName()) {
                    "features" -> {
                        reader.beginArray()
                        while (reader.hasNext()) {
                            if (cancelled.get()) throw InterruptedException("Import cancelled")
                            val result = readFeature(reader, nowSec)
                            result.rows.forEach(out)
                            invalid += result.invalid
                        }
                        reader.endArray()
                    }
                    else -> reader.skipValue()
                }
            }
            reader.endObject()
        }

        return invalid
    }

    private class FeatureResult(val rows: List<ImportRow>, val invalid: Int)

    private fun readFeature(reader: JsonReader, nowSec: Long): FeatureResult {
        var geometryType: String? = null
        var rawCoords: Coords? = null
        // Read as columns: a scalar becomes a single-element list so Point and MultiPoint share one
        // zip-by-index path below. Null = property absent.
        var times: List<Long?>? = null
        var accuracy: List<Int?>? = null
        var altitude: List<Int?>? = null
        var speed: List<Double?>? = null
        var geoPulse = false
        var velocity = false
        var bearing: List<Double?>? = null
        var battery: List<Int?>? = null
        var batteryStatus: List<Int?>? = null
        var note: List<String?>? = null

        reader.beginObject()
        while (reader.hasNext()) {
            when (reader.nextName()) {
                "geometry" -> {
                    if (reader.peek() == JsonToken.NULL) {
                        reader.nextNull()
                        continue
                    }
                    reader.beginObject()
                    while (reader.hasNext()) {
                        when (reader.nextName()) {
                            "type" -> geometryType = reader.nextString()
                            "coordinates" -> {
                                if (reader.peek() == JsonToken.NULL) {
                                    reader.nextNull()
                                } else {
                                    rawCoords = readCoords(reader)
                                }
                            }
                            else -> reader.skipValue()
                        }
                    }
                    reader.endObject()
                }
                "properties" -> {
                    if (reader.peek() == JsonToken.NULL) {
                        reader.nextNull()
                        continue
                    }
                    reader.beginObject()
                    while (reader.hasNext()) {
                        when (val name = reader.nextName()) {
                            in NamedFields.EPOCH_TIME, in NamedFields.TEXT_TIME -> {
                                val read = readList(reader) { readTimestamp(it) }
                                // A second time key, as OwnTracks' isotst beside tst, must not undo one that read.
                                if (times.orEmpty().none { it != null }) times = read
                            }
                            // Writers of the short keys put 0 where the device sent no value.
                            "acc" -> accuracy = readList(reader) { it.readNullableInt()?.takeIf { v -> v != 0 } }
                            "alt" -> altitude = readList(reader) { it.readNullableInt()?.takeIf { v -> v != 0 } }
                            in NamedFields.ACCURACY -> accuracy = readList(reader) { it.readNullableInt() }
                            in NamedFields.ALTITUDE -> altitude = readList(reader) { it.readNullableInt() }
                            in NamedFields.SPEED -> {
                                speed = readList(reader) { it.readNullableDouble() }
                                velocity = name == "velocity"
                            }
                            // GeoPulse names a point's source in sourceType and writes its velocity in km/h.
                            "sourceType" -> {
                                geoPulse = true
                                reader.skipValue()
                            }
                            in NamedFields.BEARING -> bearing = readList(reader) { it.readNullableDouble() }
                            in NamedFields.BATTERY -> battery = readList(reader) { it.readNullableInt() }
                            "battery_status" -> batteryStatus = readList(reader) { readBatteryStatus(it) }
                            "note" -> note = readList(reader) { readNullableString(it) }
                            else -> reader.skipValue()
                        }
                    }
                    reader.endObject()
                }
                else -> reader.skipValue()
            }
        }
        reader.endObject()

        val kmh = geoPulse && velocity
        // Coordinates and type may appear in any key order, so resolve the point list only now.
        val points: List<Pair<Double, Double>>? = when (geometryType) {
            "Point" -> (rawCoords as? Coords.Single)?.let { listOf(it.lon to it.lat) }
            "MultiPoint" -> (rawCoords as? Coords.Multi)?.points
            else -> null
        }
        // Wrong geometry, or coords malformed for the declared type: one invalid feature.
        if (points == null) return FeatureResult(emptyList(), 1)

        val out = ArrayList<ImportRow>(points.size)
        var invalid = 0
        for (i in points.indices) {
            val (lon, lat) = points[i]
            val ts = times?.getOrNull(i)
            if (ts == null || !isValidLocation(lat, lon, ts, nowSec)) {
                invalid++
                continue
            }
            out.add(
                ImportRow(
                    timestamp = ts,
                    latitude = lat,
                    longitude = lon,
                    accuracy = accuracy?.getOrNull(i),
                    altitude = altitude?.getOrNull(i),
                    speed = speed?.getOrNull(i)?.let { if (kmh) kmhToMps(it) else it }?.toInt(),
                    bearing = bearing?.getOrNull(i),
                    battery = battery?.getOrNull(i),
                    note = note?.getOrNull(i),
                    batteryStatus = batteryStatus?.getOrNull(i),
                )
            )
        }
        return FeatureResult(out, invalid)
    }

    private sealed class Coords {
        object Invalid : Coords()
        data class Single(val lon: Double, val lat: Double) : Coords()
        data class Multi(val points: List<Pair<Double, Double>>) : Coords()
    }

    // Flat [lon,lat] -> Single, nested [[lon,lat],...] -> Multi. Type decides Point vs MultiPoint,
    // since MultiPoint and LineString have the same coordinate nesting.
    private fun readCoords(reader: JsonReader): Coords {
        reader.beginArray()
        if (!reader.hasNext()) {
            reader.endArray()
            return Coords.Multi(emptyList())
        }
        return when (reader.peek()) {
            JsonToken.NUMBER -> {
                val lon = reader.nextDouble()
                if (!reader.hasNext() || reader.peek() != JsonToken.NUMBER) {
                    drainArray(reader)
                    return Coords.Invalid
                }
                val lat = reader.nextDouble()
                drainArray(reader)
                Coords.Single(lon, lat)
            }
            JsonToken.BEGIN_ARRAY -> {
                val points = ArrayList<Pair<Double, Double>>()
                while (reader.hasNext()) {
                    val pair = readInnerPair(reader)
                    if (pair != null) points.add(pair)
                }
                reader.endArray()
                Coords.Multi(points)
            }
            else -> {
                drainArray(reader)
                Coords.Invalid
            }
        }
    }

    // One [lon,lat,...] sub-array; null if it's not a coord pair (e.g. deeper nesting).
    private fun readInnerPair(reader: JsonReader): Pair<Double, Double>? {
        if (reader.peek() != JsonToken.BEGIN_ARRAY) {
            reader.skipValue()
            return null
        }
        reader.beginArray()
        if (!reader.hasNext() || reader.peek() != JsonToken.NUMBER) {
            drainArray(reader)
            return null
        }
        val lon = reader.nextDouble()
        if (!reader.hasNext() || reader.peek() != JsonToken.NUMBER) {
            drainArray(reader)
            return null
        }
        val lat = reader.nextDouble()
        drainArray(reader)
        return lon to lat
    }

    private fun drainArray(reader: JsonReader) {
        while (reader.hasNext()) reader.skipValue()
        reader.endArray()
    }

    // Array -> one entry per element; scalar -> single-element list. Short arrays null-fill via getOrNull.
    private inline fun <T> readList(reader: JsonReader, readOne: (JsonReader) -> T?): List<T?> {
        if (reader.peek() != JsonToken.BEGIN_ARRAY) return listOf(readOne(reader))
        val out = ArrayList<T?>()
        reader.beginArray()
        while (reader.hasNext()) out.add(readOne(reader))
        reader.endArray()
        return out
    }

    private fun readTimestamp(reader: JsonReader): Long? {
        return when (reader.peek()) {
            JsonToken.NULL -> { reader.nextNull(); null }
            JsonToken.NUMBER -> NamedFields.epochSeconds(reader.nextDouble())
            JsonToken.STRING -> NamedFields.textSeconds(reader.nextString())
            else -> { reader.skipValue(); null }
        }
    }

    private fun readNullableString(reader: JsonReader): String? = when (reader.peek()) {
        JsonToken.NULL -> { reader.nextNull(); null }
        JsonToken.STRING -> reader.nextString()
        else -> { reader.skipValue(); null }
    }

    // Accepts Colota's exported labels and Overland-style strings, or a raw numeric code.
    private fun readBatteryStatus(reader: JsonReader): Int? = when (reader.peek()) {
        JsonToken.NULL -> { reader.nextNull(); null }
        JsonToken.NUMBER -> reader.nextDouble().toInt()
        JsonToken.STRING -> batteryStatusCode(reader.nextString())
        else -> { reader.skipValue(); null }
    }

    private fun batteryStatusCode(label: String): Int? = when (label.lowercase()) {
        "charging" -> 2
        "full" -> 3
        "unplugged/discharging", "unplugged", "discharging" -> 1
        "unknown" -> 0
        else -> null
    }
}

internal fun isValidLocation(lat: Double, lon: Double, tsSec: Long, nowSec: Long): Boolean {
    if (lat.isNaN() || lon.isNaN()) return false
    if (lat < -90.0 || lat > 90.0) return false
    if (lon < -180.0 || lon > 180.0) return false
    if (tsSec <= 0) return false
    // 5-minute clock-skew tolerance; further into the future is treated as corrupt.
    if (tsSec > nowSec + 5 * 60) return false
    return true
}
