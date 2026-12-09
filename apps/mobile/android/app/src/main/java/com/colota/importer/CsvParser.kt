/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import java.io.BufferedReader
import java.io.InputStream
import java.io.InputStreamReader
import java.util.concurrent.atomic.AtomicBoolean

/** Streaming CSV parser. Column order is driven by the header; lat/lon plus one of
 *  the timestamp aliases are required, the rest are optional. */
object CsvParser {

    fun parse(
        input: InputStream,
        cancelled: AtomicBoolean,
        nowSec: Long,
    ): ParseResult {
        val rows = ArrayList<ImportRow>()
        var invalid = 0

        BufferedReader(InputStreamReader(input, Charsets.UTF_8)).use { reader ->
            val headerLine = reader.readLine()
                ?: return ParseResult(rows, invalid)
            val cols = parseHeader(headerLine)
            if (!cols.usable) {
                throw UnsupportedFormatException("CSV header lacks required columns: latitude, longitude, and a timestamp column")
            }

            val records = CsvRecords(reader)
            while (true) {
                if (cancelled.get()) throw InterruptedException("Import cancelled")
                val fields = records.next() ?: break
                val row = readDataRow(fields, cols, nowSec)
                if (row != null) rows.add(row) else invalid++
            }
        }

        return ParseResult(rows, invalid)
    }

    // Column indices into the parsed header row; -1 means "absent".
    internal data class HeaderCols(
        val lat: Int,
        val lon: Int,
        val tsNumeric: Int,
        val tsIso: Int,
        val accuracy: Int,
        val altitude: Int,
        val speed: Int,
        val bearing: Int,
        val battery: Int,
    ) {
        val usable: Boolean get() = lat >= 0 && lon >= 0 && (tsNumeric >= 0 || tsIso >= 0)
    }

    internal fun parseHeader(line: String): HeaderCols {
        val names = splitCsvLine(line.removePrefix("\uFEFF")).orEmpty()
        val parts = names.map { it.lowercase() }
        fun indexOfAny(aliases: Set<String>): Int = parts.indexOfFirst { it in aliases }
        val lat = indexOfAny(NamedFields.LATITUDE)
        val lon = indexOfAny(NamedFields.LONGITUDE)
        // GDAL, and so QGIS, writes a point's coordinates as X and Y in the first two columns.
        val gdal = lat < 0 && lon < 0 && names.take(2).toSet() == setOf("X", "Y")
        return HeaderCols(
            lat = if (gdal) names.indexOf("Y") else lat,
            lon = if (gdal) names.indexOf("X") else lon,
            tsNumeric = indexOfAny(NamedFields.EPOCH_TIME),
            tsIso = indexOfAny(NamedFields.TEXT_TIME),
            accuracy = indexOfAny(NamedFields.ACCURACY),
            altitude = indexOfAny(NamedFields.ALTITUDE),
            speed = indexOfAny(NamedFields.SPEED),
            bearing = indexOfAny(NamedFields.BEARING),
            battery = indexOfAny(NamedFields.BATTERY),
        )
    }

    private fun readDataRow(parts: List<String>, cols: HeaderCols, nowSec: Long): ImportRow? {
        fun field(idx: Int): String? = parts.getOrNull(idx)?.takeIf { it.isNotEmpty() }

        val lat = field(cols.lat)?.toDoubleOrNull() ?: return null
        val lon = field(cols.lon)?.toDoubleOrNull() ?: return null

        val ts = field(cols.tsNumeric)?.let(NamedFields::epochOrTextSeconds)
            ?: field(cols.tsIso)?.let(NamedFields::textSeconds) ?: return null

        if (!isValidLocation(lat, lon, ts, nowSec)) return null

        return ImportRow(
            timestamp = ts,
            latitude = lat,
            longitude = lon,
            accuracy = field(cols.accuracy)?.toFiniteDoubleOrNull()?.toInt(),
            altitude = field(cols.altitude)?.toFiniteDoubleOrNull()?.toInt(),
            speed = field(cols.speed)?.toFiniteDoubleOrNull()?.toInt(),
            bearing = field(cols.bearing)?.toFiniteDoubleOrNull(),
            battery = field(cols.battery)?.toFiniteDoubleOrNull()?.toInt(),
        )
    }

    // Null while a quote is open, since its field may go on in the next line.
    internal fun splitCsvLine(line: String): List<String>? {
        val fields = ArrayList<String>()
        val field = StringBuilder()
        var quoted = false
        var i = 0
        while (i < line.length) {
            val c = line[i]
            when {
                c == '"' && quoted && line.getOrNull(i + 1) == '"' -> { field.append('"'); i++ }
                c == '"' -> quoted = !quoted
                c == ',' && !quoted -> { fields.add(field.toString().trim()); field.setLength(0) }
                else -> field.append(c)
            }
            i++
        }
        if (quoted) return null
        fields.add(field.toString().trim())
        return fields
    }
}
