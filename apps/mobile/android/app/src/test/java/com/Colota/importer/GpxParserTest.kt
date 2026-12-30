/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.xmlpull.v1.XmlPullParserException
import java.util.concurrent.atomic.AtomicBoolean

@RunWith(RobolectricTestRunner::class)
class GpxParserTest {

    private val cancelled = AtomicBoolean(false)
    private val nowSec = 1_750_000_000L

    @Test
    fun `a DOCTYPE is refused wherever it stands before the root, since its entities could fill the heap`() {
        for (padding in listOf(0, 10_000)) {
            val file = """<?xml version="1.0"?><!--${" ".repeat(padding)}--><!DOCTYPE gpx [<!ENTITY a "aaaaaaaaaa">
                <!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]><gpx><name>&b;</name></gpx>"""
            val refused = assertThrows(UnsupportedFormatException::class.java) {
                GpxParser.parse(file.byteInputStream(), cancelled, nowSec)
            }
            assertTrue(refused.message!!.contains("DOCTYPE"))
        }
    }

    @Test
    fun `parses Colota GPX export with track-points and extensions`() {
        val gpx = """
            <?xml version="1.0" encoding="UTF-8"?>
            <gpx version="1.1" creator="Colota">
              <trk>
                <name>Test</name>
                <trkseg>
                  <trkpt lat="52.500000" lon="13.400000">
                    <ele>30</ele>
                    <time>2024-01-01T12:00:00.000Z</time>
                    <extensions>
                      <accuracy>5</accuracy>
                      <speed>2</speed>
                      <battery>80</battery>
                    </extensions>
                  </trkpt>
                </trkseg>
              </trk>
            </gpx>
        """.trimIndent()

        val result = GpxParser.parse(gpx.byteInputStream(), cancelled, nowSec)
        assertEquals(0, result.invalid)
        assertEquals(1, result.rows.size)
        val row = result.rows[0]
        assertEquals(52.5, row.latitude, 1e-9)
        assertEquals(13.4, row.longitude, 1e-9)
        assertEquals(1_704_110_400L, row.timestamp)
        assertEquals(30, row.altitude)
        assertEquals(5, row.accuracy)
        assertEquals(2, row.speed)
        assertEquals(80, row.battery)
    }

    @Test
    fun `parses GPX waypoints and track-points together`() {
        val gpx = """
            <?xml version="1.0" encoding="UTF-8"?>
            <gpx version="1.1">
              <wpt lat="52.5" lon="13.4">
                <time>2024-01-01T12:00:00Z</time>
              </wpt>
              <trk>
                <trkseg>
                  <trkpt lat="52.6" lon="13.5">
                    <time>2024-01-01T12:01:00Z</time>
                  </trkpt>
                </trkseg>
              </trk>
            </gpx>
        """.trimIndent()

        val result = GpxParser.parse(gpx.byteInputStream(), cancelled, nowSec)
        assertEquals(2, result.rows.size)
        assertEquals(52.5, result.rows[0].latitude, 1e-9)
        assertEquals(52.6, result.rows[1].latitude, 1e-9)
    }

    @Test
    fun `parses Garmin TrackPointExtension nested namespaced extensions`() {
        val gpx = """
            <?xml version="1.0" encoding="UTF-8"?>
            <gpx version="1.1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
              <trk><trkseg>
                <trkpt lat="52.5" lon="13.4">
                  <time>2024-01-01T12:00:00Z</time>
                  <extensions>
                    <gpxtpx:TrackPointExtension>
                      <gpxtpx:speed>3.5</gpxtpx:speed>
                      <gpxtpx:course>180.0</gpxtpx:course>
                    </gpxtpx:TrackPointExtension>
                  </extensions>
                </trkpt>
              </trkseg></trk>
            </gpx>
        """.trimIndent()

        val result = GpxParser.parse(gpx.byteInputStream(), cancelled, nowSec)
        assertEquals(1, result.rows.size)
        assertEquals(3, result.rows[0].speed)
        assertEquals(180.0, result.rows[0].bearing!!, 1e-9)
    }

    @Test
    fun `drops trkpt without time as invalid`() {
        val gpx = """
            <?xml version="1.0" encoding="UTF-8"?>
            <gpx version="1.1">
              <trk><trkseg>
                <trkpt lat="52.5" lon="13.4"><ele>30</ele></trkpt>
              </trkseg></trk>
            </gpx>
        """.trimIndent()

        val result = GpxParser.parse(gpx.byteInputStream(), cancelled, nowSec)
        assertEquals(1, result.invalid)
        assertTrue(result.rows.isEmpty())
    }

    @Test
    fun `reads speed and course written straight into the trkpt, as GPX 1_0 has them`() {
        val gpx = """
            <?xml version="1.0" encoding="UTF-8"?>
            <gpx version="1.0" xmlns="http://www.topografix.com/GPX/1/0">
              <trk><trkseg>
                <trkpt lat="52.5" lon="13.4">
                  <ele>30</ele>
                  <time>2024-01-01T12:00:00Z</time>
                  <course>181.5</course>
                  <speed>4.7</speed>
                  <src>gps</src>
                  <hdop>0.9</hdop>
                </trkpt>
              </trkseg></trk>
            </gpx>
        """.trimIndent()

        val row = GpxParser.parse(gpx.byteInputStream(), cancelled, nowSec).rows.single()
        assertEquals(4, row.speed)
        assertEquals(181.5, row.bearing!!, 1e-9)
    }

    @Test
    fun `a value that isn't finite reads as unknown, so no NaN heading fails the upload queue`() {
        val gpx = """
            <?xml version="1.0" encoding="UTF-8"?>
            <gpx version="1.0">
              <trk><trkseg>
                <trkpt lat="52.5" lon="13.4">
                  <ele>Infinity</ele>
                  <time>2024-01-01T12:00:00Z</time>
                  <course>NaN</course>
                  <speed>Infinity</speed>
                </trkpt>
              </trkseg></trk>
            </gpx>
        """.trimIndent()

        val row = GpxParser.parse(gpx.byteInputStream(), cancelled, nowSec).rows.single()
        assertNull(row.altitude)
        assertNull(row.bearing)
        assertNull(row.speed)
    }

    @Test
    fun `cancellation flag interrupts parse`() {
        val gpx = "<?xml version=\"1.0\"?><gpx><trk><trkseg>" +
            "<trkpt lat=\"1\" lon=\"1\"><time>2024-01-01T00:00:00Z</time></trkpt>".repeat(1000) +
            "</trkseg></trk></gpx>"
        try {
            GpxParser.parse(gpx.byteInputStream(), AtomicBoolean(true), nowSec)
        } catch (_: InterruptedException) {
            return
        }
        throw AssertionError("expected InterruptedException")
    }

    @Test
    fun `a file cut off inside a point fails instead of reading forever`() {
        val start = "<gpx><trk><trkseg>"
        val point = "<trkpt lat=\"1\" lon=\"1\"><ele>3</ele><time>2024-01-01T00:00:00Z</time><extensions><speed>2</speed>" +
            "<TrackPointExtension><hr>3</hr></TrackPointExtension></extensions></trkpt>"

        for (cut in cutsAfterTags(point)) {
            assertThrows("cut after $cut", XmlPullParserException::class.java) {
                withinSeconds { GpxParser.parse((start + cut).byteInputStream(), cancelled, nowSec) }
            }
        }
        assertEquals(1, GpxParser.parse((start + point).byteInputStream(), cancelled, nowSec).rows.size)
    }

    @Test
    fun `a file cut off between points keeps them and says it is truncated, and a complete one does not`() {
        val point = "<trkpt lat=\"1\" lon=\"1\"><time>2024-01-01T00:00:00Z</time></trkpt>"
        val start = "<gpx><trk><trkseg>$point"
        val end = "</trkseg></trk></gpx>"

        for (cut in listOf("") + cutsAfterTags(end)) {
            val result = GpxParser.parse((start + cut).byteInputStream(), cancelled, nowSec)
            assertEquals("cut after $cut", 1, result.rows.size)
            assertTrue("cut after $cut", result.truncated)
        }
        assertFalse(GpxParser.parse((start + end + "\n").byteInputStream(), cancelled, nowSec).truncated)
    }
}
