/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import android.util.JsonReader
import android.util.JsonToken
import com.Colota.util.AppLogger
import com.Colota.util.BatteryStatus
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.ZipInputStream

/** Dawarich's account export: a ZIP with a `manifest.json` and one point per line in `points/YYYY/YYYY-MM.jsonl`. */
object DawarichArchiveParser {

    private const val TAG = "DawarichArchiveParser"
    private const val SKIP_BUFFER = 64 * 1024

    fun read(input: InputStream, cancelled: AtomicBoolean, nowSec: Long, out: (ImportRow) -> Unit): Int {
        var invalid = 0
        var manifest = false
        ZipInputStream(input).use { zip ->
            while (true) {
                if (cancelled.get()) throw InterruptedException("Import cancelled")
                val name = zip.nextEntry?.name ?: break
                when {
                    name.startsWith("Takeout/") -> throw UnsupportedFormatException("Google Takeout ZIP")
                    name == "manifest.json" -> manifest = readManifest(JsonReader(zip.reader(Charsets.UTF_8)))
                    name.startsWith("points/") && name.endsWith(".jsonl") ->
                        invalid += readPoints(JsonReader(zip.reader(Charsets.UTF_8)), cancelled, nowSec, out)
                }
                skip(zip, cancelled)
            }
        }
        if (!manifest) throw UnsupportedFormatException("ZIP without a Dawarich manifest")
        return invalid
    }

    // Not closed: closing the reader would close the ZIP. Lenient reads one object per line.
    private fun readPoints(
        reader: JsonReader,
        cancelled: AtomicBoolean,
        nowSec: Long,
        out: (ImportRow) -> Unit,
    ): Int {
        reader.isLenient = true
        var invalid = 0
        while (reader.peek() != JsonToken.END_DOCUMENT) {
            if (cancelled.get()) throw InterruptedException("Import cancelled")
            val row = readPoint(reader, nowSec)
            if (row == null) invalid++ else out(row)
        }
        return invalid
    }

    private fun readPoint(reader: JsonReader, nowSec: Long): ImportRow? {
        var ts: Long? = null
        var lat: Double? = null
        var lon: Double? = null
        var accuracy: Int? = null
        var altitude: Int? = null
        var bearing: Double? = null
        var battery: Int? = null
        var batteryStatus: Int? = null
        reader.beginObject()
        while (reader.hasNext()) {
            when (reader.nextName()) {
                "timestamp" -> ts = reader.readNullableDouble()?.toLong()
                "latitude" -> lat = reader.readNullableDouble()
                "longitude" -> lon = reader.readNullableDouble()
                "accuracy" -> accuracy = reader.readNullableInt()?.takeIf { it >= 0 }
                "altitude" -> altitude = reader.readNullableInt()
                "course" -> bearing = reader.readNullableDouble()?.takeIf { it in 0.0..360.0 }
                "battery" -> battery = reader.readNullableInt()?.takeIf { it in 0..100 }
                "battery_status" ->
                    batteryStatus = reader.readNullableInt()?.takeIf { it in BatteryStatus.UNKNOWN..BatteryStatus.FULL }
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
            // An archive mixes km/h and m/s in `velocity`.
            speed = null,
            bearing = bearing,
            battery = battery,
            batteryStatus = batteryStatus,
        )
    }

    // Other ZIPs carry a manifest.json too; only one that names its format is Dawarich's.
    private fun readManifest(reader: JsonReader): Boolean {
        var format: String? = null
        var version: String? = null
        try {
            reader.beginObject()
            while (reader.hasNext()) {
                val key = reader.nextName()
                val scalar = reader.peek() == JsonToken.STRING || reader.peek() == JsonToken.NUMBER
                when {
                    !scalar -> reader.skipValue()
                    key == "format_version" -> format = reader.nextString()
                    key == "dawarich_version" -> version = reader.nextString()
                    else -> reader.skipValue()
                }
            }
        } catch (_: IOException) {
            return false
        } catch (_: IllegalStateException) {
            return false
        }
        if (format == null) return false
        AppLogger.i(TAG, "Dawarich archive: format_version $format, dawarich_version $version")
        return true
    }

    // ZipInputStream inflates a skipped entry to its end without looking at the cancel flag.
    private fun skip(zip: ZipInputStream, cancelled: AtomicBoolean) {
        val buffer = ByteArray(SKIP_BUFFER)
        while (zip.read(buffer) >= 0) {
            if (cancelled.get()) throw InterruptedException("Import cancelled")
        }
    }
}
