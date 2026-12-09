/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeFormatterBuilder
import java.time.format.DateTimeParseException
import java.time.format.ResolverStyle
import java.time.temporal.ChronoField

/** The names a CSV header, KML `ExtendedData` or GeoJSON properties give a location's fields, and how their times read. */
internal object NamedFields {

    val LATITUDE = setOf("latitude", "lat")
    val LONGITUDE = setOf("longitude", "lon", "lng", "long")
    val EPOCH_TIME = setOf("timestamp", "ts", "tst")
    val TEXT_TIME = setOf("iso_time", "time", "datetime", "date_time", "isotst")
    val ACCURACY = setOf("accuracy", "acc")
    val ALTITUDE = setOf("altitude", "alt", "elevation", "ele")
    val SPEED = setOf("speed", "velocity")
    val BEARING = setOf("bearing", "heading", "course", "bear", "cog")
    val BATTERY = setOf("battery", "batt")

    // GDAL, and so QGIS, writes `2023/11/14 22:13:20+00` to CSV and KML. Without its offset a time names no instant.
    private val GDAL_TIME: DateTimeFormatter = DateTimeFormatterBuilder()
        .appendPattern("uuuu/MM/dd HH:mm:ss")
        .appendFraction(ChronoField.NANO_OF_SECOND, 0, 9, true)
        .appendOffset("+HHmm", "Z")
        .toFormatter()
        .withResolverStyle(ResolverStyle.STRICT)

    // Colota writes seconds; some other writers milliseconds.
    fun epochSeconds(n: Double): Long = if (n > 1e12) (n / 1000).toLong() else n.toLong()

    fun textSeconds(text: String): Long? = if (text.getOrNull(4) != '/') parseIso8601Seconds(text) else try {
        OffsetDateTime.parse(text, GDAL_TIME).toEpochSecond()
    } catch (_: DateTimeParseException) {
        null
    }

    // QGIS writes a DateTime field named timestamp as text.
    fun epochOrTextSeconds(text: String): Long? = text.toDoubleOrNull()?.let(::epochSeconds) ?: textSeconds(text)
}
