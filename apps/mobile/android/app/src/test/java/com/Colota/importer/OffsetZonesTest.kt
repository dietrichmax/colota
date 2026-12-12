/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import com.Colota.colotaserver.blocks.PointRows
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId

class OffsetZonesTest {

    // The zone must give the point the local date and time its file wrote.
    private fun assertKeepsLocalTime(text: String) {
        val (seconds, zone) = OffsetZones.read(text)!!
        val written = OffsetDateTime.parse(text)
        assertEquals(written.toEpochSecond(), seconds)
        assertEquals(written.toLocalDateTime(), Instant.ofEpochSecond(seconds).atZone(ZoneId.of(zone!!)).toLocalDateTime())
    }

    @Test
    fun `a whole-hour offset reads as its Etc zone, as PointRows does for a fixed offset`() {
        assertEquals("Etc/GMT-1", OffsetZones.read("2024-01-01T12:00:00.000+01:00")!!.second)
        assertEquals("Etc/GMT+5", OffsetZones.read("2024-01-01T12:00:00-05:00")!!.second)
        assertEquals("UTC", OffsetZones.read("2024-01-01T12:00:00+00:00")!!.second)
    }

    @Test
    fun `a half or three-quarter hour offset keeps its local date through a region zone`() {
        assertKeepsLocalTime("2024-01-01T00:30:00+05:30")
        assertKeepsLocalTime("2024-01-01T00:30:00+05:45")
        assertKeepsLocalTime("2024-07-01T00:30:00+03:30")
    }

    @Test
    fun `the zone found for an offset is checked again at each time, since daylight saving moves it`() {
        // +10:30 is Adelaide's summer time in January and Lord Howe's standard time in July.
        assertKeepsLocalTime("2024-01-15T00:30:00+10:30")
        assertKeepsLocalTime("2024-07-15T00:30:00+10:30")
    }

    @Test
    fun `a time in UTC notation names no zone, so the point keeps the phone's`() {
        assertEquals(1_704_110_400L to null, OffsetZones.read("2024-01-01T12:00:00Z"))
    }

    @Test
    fun `a minus zero offset means an unknown one, like Z`() {
        assertNull(OffsetZones.read("2024-01-01T12:00:00-00:00")!!.second)
    }

    @Test
    fun `every zone it gives reaches Colota Server unchanged`() {
        val texts = (-12..14).map { "2024-01-01T12:00:00%+03d:00".format(it) } +
            listOf("+05:30", "+05:45", "+09:30", "-03:30", "+06:30").map { "2024-01-01T12:00:00$it" }
        for (text in texts) {
            val zone = OffsetZones.read(text)!!.second!!
            assertEquals(text, zone, PointRows.ianaZone(zone))
        }
    }

    @Test
    fun `an offset no zone had then gives no zone, and text that is no time gives nothing`() {
        assertNull(OffsetZones.read("2024-01-01T12:00:00+05:17")!!.second)
        assertNull(OffsetZones.read("yesterday"))
    }
}
