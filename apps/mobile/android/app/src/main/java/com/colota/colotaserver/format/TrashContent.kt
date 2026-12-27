/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.format

import com.Colota.colotaserver.blocks.DayBlocks.SECONDS_PER_DAY
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** What a trash entry hides, as FORMATS.md has it (Trash) and `web/src/history/trash.ts` reads it. */
internal sealed class TrashContent {

    /** The first and last Unix second a point of it can have, in any zone. */
    abstract val seconds: LongRange

    abstract fun hides(timestamp: Long, zone: ZoneId): Boolean

    /** Local dates, each in the zone of its points. */
    class Days(val from: LocalDate, val to: LocalDate) : TrashContent() {
        override val seconds = from.toEpochDay() * SECONDS_PER_DAY - ZONE_SECONDS until
            (to.toEpochDay() + 1) * SECONDS_PER_DAY + ZONE_SECONDS

        override fun hides(timestamp: Long, zone: ZoneId) =
            Instant.ofEpochSecond(timestamp).atZone(zone).toLocalDate() in from..to
    }

    class Times(val ranges: List<LongRange>) : TrashContent() {
        override val seconds = ranges.minOf { it.first }..ranges.maxOf { it.last }

        override fun hides(timestamp: Long, zone: ZoneId) = ranges.any { timestamp in it }
    }

    companion object {
        // A zone is at most 14 hours from UTC.
        private const val ZONE_SECONDS = 14 * 3600L
        private const val MAX_RANGES = 500
        // The last second a browser can show.
        private const val MAX_SECONDS = 8_640_000_000_000L

        /** The JSON of an entry that hides [range]; [kind] is `trip` or `point`, [zone] an IANA name. */
        fun json(kind: String, zone: String, range: LongRange, points: Int): String =
            JSONObject().put("kind", kind).put("zone", zone).put("points", points)
                .put("ranges", JSONArray().put(JSONArray().put(range.first).put(range.last))).toString()

        /** The content in [json], or null when it breaks a rule of FORMATS.md. */
        fun of(json: String): TrashContent? = try {
            val fields = JSONObject(json)
            when {
                wholeNumber(fields.opt("points"), 0) == null -> null
                fields.opt("kind") == "days" -> daysOf(fields.opt("from"), fields.opt("to"))
                fields.opt("zone") !is String -> null
                else -> timesOf(fields.optJSONArray("ranges"))
            }
        } catch (e: JSONException) {
            null
        }

        private fun daysOf(from: Any?, to: Any?): Days? {
            val first = dateOf(from) ?: return null
            val last = dateOf(to) ?: return null
            return if (first <= last) Days(first, last) else null
        }

        private fun dateOf(value: Any?): LocalDate? = try {
            // Java also reads years of five digits with a sign.
            (value as? String)?.takeIf { it.length == 10 }?.let(LocalDate::parse)
        } catch (e: DateTimeException) {
            null
        }

        private fun timesOf(ranges: JSONArray?): Times? {
            if (ranges == null || ranges.length() !in 1..MAX_RANGES) return null
            return Times(List(ranges.length()) { rangeOf(ranges.optJSONArray(it)) ?: return null })
        }

        private fun rangeOf(pair: JSONArray?): LongRange? {
            if (pair?.length() != 2) return null
            val first = wholeNumber(pair.opt(0), 0) ?: return null
            val last = wholeNumber(pair.opt(1), first) ?: return null
            return if (last <= MAX_SECONDS) first..last else null
        }
    }
}
