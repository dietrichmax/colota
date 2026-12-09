/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime
import java.time.format.DateTimeParseException
import java.util.concurrent.ConcurrentHashMap

/** The IANA zone of a time written with its local offset, as Google Timeline's on-device export writes each time. */
internal object OffsetZones {

    private val REGIONS = setOf("Africa", "America", "Antarctica", "Asia", "Atlantic", "Australia", "Europe", "Indian", "Pacific")

    private val regions: List<String> by lazy { ZoneId.getAvailableZoneIds().filter { it.substringBefore('/') in REGIONS }.sorted() }

    private val lastMatch = ConcurrentHashMap<Int, ZoneId>()

    /** Epoch seconds and the zone; no zone for `Z` or `-00:00`, which say nothing about where the time was. */
    fun read(text: String): Pair<Long, String?>? {
        val time = try {
            ZonedDateTime.parse(text)
        } catch (_: DateTimeParseException) {
            return null
        }
        val unknown = text.endsWith('Z', ignoreCase = true) || text.endsWith("-00:00")
        return time.toEpochSecond() to if (unknown) null else zoneOf(time.offset, time.toInstant())
    }

    // A whole hour as PointRows.ianaZone reads a fixed offset; any other as a zone with that offset then, so the point keeps its local date.
    private fun zoneOf(offset: ZoneOffset, at: Instant): String? {
        val seconds = offset.totalSeconds
        if (seconds % 3600 == 0) {
            val hours = seconds / 3600
            return when {
                hours == 0 -> "UTC"
                // Etc zones count the other way round: Etc/GMT-5 is five hours ahead of UTC.
                hours in -12..14 -> "Etc/GMT${if (hours > 0) "-" else "+"}${kotlin.math.abs(hours)}"
                else -> null
            }
        }
        lastMatch[seconds]?.takeIf { it.rules.getOffset(at) == offset }?.let { return it.id }
        val zone = regions.asSequence().map(ZoneId::of).firstOrNull { it.rules.getOffset(at) == offset } ?: return null
        lastMatch[seconds] = zone
        return zone.id
    }
}
