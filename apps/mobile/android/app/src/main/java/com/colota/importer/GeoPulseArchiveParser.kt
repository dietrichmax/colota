/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import android.util.JsonReader
import android.util.JsonToken
import com.Colota.util.AppLogger
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.ZipInputStream

/** GeoPulse's export: a ZIP with a `metadata.json` that names its format and the points in `raw-gps-data.json`. */
object GeoPulseArchiveParser {

    private const val TAG = "GeoPulseArchiveParser"

    fun read(input: InputStream, cancelled: AtomicBoolean, nowSec: Long, out: (ImportRow) -> Unit): Int {
        var invalid = 0
        var metadata = false
        var points = false
        ZipInputStream(input).use { zip ->
            while (true) {
                if (cancelled.get()) throw InterruptedException("Import cancelled")
                when (zip.nextEntry?.name ?: break) {
                    "metadata.json" -> {
                        if (!readMetadata(JsonReader(zip.reader(Charsets.UTF_8)))) {
                            throw UnsupportedFormatException("ZIP whose metadata.json is not GeoPulse's")
                        }
                        metadata = true
                    }
                    "raw-gps-data.json" -> {
                        invalid += readGpsData(JsonReader(zip.reader(Charsets.UTF_8)), cancelled, nowSec, out)
                        points = true
                    }
                }
                zip.skipEntry(cancelled)
            }
        }
        if (!metadata) throw UnsupportedFormatException("ZIP without GeoPulse metadata")
        if (!points) AppLogger.i(TAG, "GeoPulse archive without raw-gps-data.json")
        return invalid
    }

    // Not closed: closing the reader would close the ZIP.
    private fun readGpsData(
        reader: JsonReader,
        cancelled: AtomicBoolean,
        nowSec: Long,
        out: (ImportRow) -> Unit,
    ): Int {
        var invalid = 0
        reader.beginObject()
        while (reader.hasNext()) {
            if (reader.nextName() != "points" || reader.peek() != JsonToken.BEGIN_ARRAY) {
                reader.skipValue()
                continue
            }
            reader.beginArray()
            while (reader.hasNext()) {
                if (cancelled.get()) throw InterruptedException("Import cancelled")
                val row = readPoint(reader, nowSec)
                if (row == null) invalid++ else out(row)
            }
            reader.endArray()
        }
        reader.endObject()
        return invalid
    }

    private fun readPoint(reader: JsonReader, nowSec: Long): ImportRow? {
        if (reader.peek() != JsonToken.BEGIN_OBJECT) {
            reader.skipValue()
            return null
        }
        var ts: Long? = null
        var lat: Double? = null
        var lon: Double? = null
        var accuracy: Int? = null
        var altitude: Int? = null
        var speed: Int? = null
        var battery: Int? = null
        reader.beginObject()
        while (reader.hasNext()) {
            when (reader.nextName()) {
                "timestamp" -> ts = if (reader.peek() == JsonToken.STRING) {
                    parseIso8601Seconds(reader.nextString())
                } else {
                    reader.skipValue()
                    null
                }
                "latitude" -> lat = reader.readNullableDouble()
                "longitude" -> lon = reader.readNullableDouble()
                "accuracy" -> accuracy = reader.readNullableInt()?.takeIf { it >= 0 }
                "altitude" -> altitude = reader.readNullableInt()
                "speed" -> speed = reader.readNullableDouble()?.let(::kmhToMps)?.toInt()
                "battery" -> battery = reader.readNullableInt()?.takeIf { it in 0..100 }
                else -> reader.skipValue()
            }
        }
        reader.endObject()
        if (ts == null || lat == null || lon == null || !isValidLocation(lat, lon, ts, nowSec)) return null
        return ImportRow(
            timestamp = ts,
            latitude = lat,
            longitude = lon,
            accuracy = accuracy,
            altitude = altitude,
            speed = speed,
            bearing = null,
            battery = battery,
        )
    }

    private fun readMetadata(reader: JsonReader): Boolean {
        var format: String? = null
        var version: String? = null
        try {
            reader.beginObject()
            while (reader.hasNext()) {
                val key = reader.nextName()
                val text = reader.peek() == JsonToken.STRING || reader.peek() == JsonToken.NUMBER
                when {
                    !text -> reader.skipValue()
                    key == "format" -> format = reader.nextString()
                    key == "version" -> version = reader.nextString()
                    else -> reader.skipValue()
                }
            }
        } catch (_: IOException) {
            return false
        } catch (_: IllegalStateException) {
            return false
        }
        if (format != "geopulse") return false
        AppLogger.i(TAG, "GeoPulse archive: version $version")
        return true
    }
}

// GeoPulse writes speed in km/h, in its archive and in its GeoJSON and CSV exports; below zero means unknown.
internal fun kmhToMps(kmh: Double): Double? = if (kmh >= 0) kmh / 3.6 else null
