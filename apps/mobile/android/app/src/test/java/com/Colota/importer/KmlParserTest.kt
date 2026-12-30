/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.xmlpull.v1.XmlPullParserException
import java.util.concurrent.atomic.AtomicBoolean

@RunWith(RobolectricTestRunner::class)
class KmlParserTest {

    private val cancelled = AtomicBoolean(false)
    private val nowSec = 1_750_000_000L

    @Test
    fun `a DOCTYPE is refused wherever it stands before the root, since its entities could fill the heap`() {
        for (padding in listOf(0, 10_000)) {
            val file = """<?xml version="1.0"?><!--${" ".repeat(padding)}--><!DOCTYPE kml [<!ENTITY a "aaaaaaaaaa">
                <!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]><kml><name>&b;</name></kml>"""
            val refused = assertThrows(UnsupportedFormatException::class.java) {
                KmlParser.parse(file.byteInputStream(), cancelled, nowSec)
            }
            assertTrue(refused.message!!.contains("DOCTYPE"))
        }
    }

    @Test
    fun `parses Colota KML export Point Placemark with TimeStamp`() {
        val kml = """
            <?xml version="1.0" encoding="UTF-8"?>
            <kml xmlns="http://www.opengis.net/kml/2.2">
              <Document>
                <Placemark>
                  <TimeStamp><when>2024-01-01T12:00:00.000Z</when></TimeStamp>
                  <Point>
                    <coordinates>13.4,52.5,30</coordinates>
                  </Point>
                </Placemark>
              </Document>
            </kml>
        """.trimIndent()

        val result = KmlParser.parse(kml.byteInputStream(), cancelled, nowSec)
        assertEquals(0, result.invalid)
        assertEquals(1, result.rows.size)
        val row = result.rows[0]
        // KML coordinates are lon,lat - the parser must flip back.
        assertEquals(52.5, row.latitude, 1e-9)
        assertEquals(13.4, row.longitude, 1e-9)
        assertEquals(30, row.altitude)
        assertEquals(1_704_110_400L, row.timestamp)
    }

    @Test
    fun `skips style-only Placemarks without counting them as invalid`() {
        val kml = """
            <?xml version="1.0" encoding="UTF-8"?>
            <kml xmlns="http://www.opengis.net/kml/2.2">
              <Document>
                <Style id="pathStyle"><LineStyle><color>ff0000ff</color></LineStyle></Style>
                <Placemark>
                  <TimeStamp><when>2024-01-01T12:00:00Z</when></TimeStamp>
                  <Point><coordinates>13.4,52.5</coordinates></Point>
                </Placemark>
                <Placemark>
                  <name>Track Path</name>
                  <styleUrl>#pathStyle</styleUrl>
                </Placemark>
              </Document>
            </kml>
        """.trimIndent()

        val result = KmlParser.parse(kml.byteInputStream(), cancelled, nowSec)
        assertEquals(1, result.rows.size)
        assertEquals("metadata-only Placemark shouldn't count as invalid", 0, result.invalid)
    }

    @Test
    fun `drops LineString-only Placemark since vertices have no per-point time`() {
        val kml = """
            <?xml version="1.0" encoding="UTF-8"?>
            <kml xmlns="http://www.opengis.net/kml/2.2">
              <Document>
                <Placemark>
                  <LineString>
                    <coordinates>13.4,52.5 13.5,52.6 13.6,52.7</coordinates>
                  </LineString>
                </Placemark>
              </Document>
            </kml>
        """.trimIndent()

        val result = KmlParser.parse(kml.byteInputStream(), cancelled, nowSec)
        assertTrue(result.rows.isEmpty())
        assertEquals("three skipped vertices counted as invalid", 3, result.invalid)
    }

    @Test
    fun `reads a gx Track whose when and coord alternate, and the same track as a LineString beside it counts as nothing lost`() {
        val kml = """
            <?xml version="1.0" encoding="UTF-8"?>
            <kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
              <Document>
                <Placemark>
                  <LineString><coordinates>13.4,52.5,30 13.5,52.6,31</coordinates></LineString>
                </Placemark>
                <Placemark>
                  <gx:Track>
                    <gx:altitudeMode>absolute</gx:altitudeMode>
                    <when>2024-01-01T12:00:00.000Z</when>
                    <gx:coord>13.4 52.5 30</gx:coord>
                    <when>2024-01-01T13:00:01+01:00</when>
                    <gx:coord>13.5 52.6</gx:coord>
                  </gx:Track>
                </Placemark>
              </Document>
            </kml>
        """.trimIndent()

        val result = KmlParser.parse(kml.byteInputStream(), cancelled, nowSec)
        assertEquals(listOf(1_704_110_400L, 1_704_110_401L), result.rows.map { it.timestamp })
        assertEquals(listOf(52.5 to 13.4, 52.6 to 13.5), result.rows.map { it.latitude to it.longitude })
        assertEquals(listOf(30, null), result.rows.map { it.altitude })
        assertEquals(0, result.invalid)
    }

    @Test
    fun `reads the tracks of a gx MultiTrack whose times come before their coordinates`() {
        val kml = """
            <?xml version="1.0" encoding="UTF-8"?>
            <kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
              <Placemark>
                <gx:MultiTrack>
                  <gx:interpolate>0</gx:interpolate>
                  <gx:Track>
                    <when>2024-01-01T12:00:00Z</when>
                    <when>2024-01-01T12:00:10Z</when>
                    <gx:coord>13.4 52.5 30</gx:coord>
                    <gx:coord>13.5 52.6 31</gx:coord>
                    <ExtendedData><SchemaData schemaUrl="#s"><gx:SimpleArrayData name="speed"><gx:value>3</gx:value></gx:SimpleArrayData></SchemaData></ExtendedData>
                  </gx:Track>
                  <gx:Track>
                    <when>2024-01-01T12:01:00Z</when>
                    <gx:coord>13.6 52.7 32</gx:coord>
                  </gx:Track>
                </gx:MultiTrack>
              </Placemark>
            </kml>
        """.trimIndent()

        val result = KmlParser.parse(kml.byteInputStream(), cancelled, nowSec)
        assertEquals(0, result.invalid)
        assertEquals(listOf(1_704_110_400L, 1_704_110_410L, 1_704_110_460L), result.rows.map { it.timestamp })
        assertEquals(listOf(52.5, 52.6, 52.7), result.rows.map { it.latitude })
    }

    @Test
    fun `a track point without its time or coordinate is invalid and does not shift the pairs after it`() {
        val kml = """
            <?xml version="1.0" encoding="UTF-8"?>
            <kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
              <Placemark>
                <gx:Track>
                  <when>not a time</when>
                  <when>2024-01-01T12:00:10Z</when>
                  <when>2024-01-01T12:00:20Z</when>
                  <when/>
                  <gx:coord>13.4 52.5</gx:coord>
                  <gx:coord>13.5 52.6</gx:coord>
                  <gx:coord/>
                  <gx:coord>13.7 52.8</gx:coord>
                </gx:Track>
              </Placemark>
            </kml>
        """.trimIndent()

        val result = KmlParser.parse(kml.byteInputStream(), cancelled, nowSec)
        assertEquals(listOf(1_704_110_410L to 52.6), result.rows.map { it.timestamp to it.latitude })
        assertEquals(3, result.invalid)
    }

    @Test
    fun `a Placemark with a timed Point and a gx Track gives both, and the Point's time stays off the track`() {
        val kml = """
            <?xml version="1.0" encoding="UTF-8"?>
            <kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
              <Placemark>
                <TimeStamp><when>2024-01-01T11:00:00Z</when></TimeStamp>
                <Point><coordinates>13.0,52.0</coordinates></Point>
                <gx:Track>
                  <when>2024-01-01T12:00:00Z</when>
                  <gx:coord>13.4 52.5</gx:coord>
                </gx:Track>
              </Placemark>
            </kml>
        """.trimIndent()

        val result = KmlParser.parse(kml.byteInputStream(), cancelled, nowSec)
        assertEquals(0, result.invalid)
        assertEquals(setOf(1_704_106_800L to 52.0, 1_704_110_400L to 52.5), result.rows.map { it.timestamp to it.latitude }.toSet())
    }

    @Test
    fun `Colota's own KML export reads back whole, its Track Path LineString counting as nothing lost`() {
        val kml = javaClass.getResource("/golden/export/points.kml")!!.openStream()

        val result = KmlParser.parse(kml, cancelled, nowSec)
        assertEquals(6, result.rows.size)
        assertEquals(0, result.invalid)
    }

    @Test
    fun `parseCoordinatesText handles whitespace-separated tuples`() {
        val text = """
            13.4,52.5,30
            13.5,52.6
            13.6,52.7,40
        """.trimIndent()
        val parsed = KmlParser.parseCoordinatesText(text)
        assertEquals(3, parsed.size)
        assertEquals(52.5 to 13.4, parsed[0].first to parsed[0].second)
        assertEquals(30, parsed[0].third)
        assertEquals(52.6 to 13.5, parsed[1].first to parsed[1].second)
        assertNotNull("alt 30 should round-trip", parsed[0].third)
    }

    @Test
    fun `cancellation flag interrupts parse`() {
        val kml = """<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>""" +
            ("<Placemark><TimeStamp><when>2024-01-01T12:00:00Z</when></TimeStamp>" +
                "<Point><coordinates>13.4,52.5</coordinates></Point></Placemark>").repeat(1000) +
            "</Document></kml>"
        try {
            KmlParser.parse(kml.byteInputStream(), AtomicBoolean(true), nowSec)
        } catch (_: InterruptedException) {
            return
        }
        throw AssertionError("expected InterruptedException")
    }

    @Test
    fun `Colota's own KML export brings back accuracy, speed, bearing and battery from its ExtendedData`() {
        val kml = javaClass.getResource("/golden/export/points.kml")!!.openStream()

        val first = KmlParser.parse(kml, cancelled, nowSec).rows.single { it.latitude == 48.137154 }
        assertEquals(8, first.accuracy)
        assertEquals(520, first.altitude)
        assertEquals(1, first.speed)
        assertEquals(270.5, first.bearing!!, 1e-9)
        assertEquals(91, first.battery)
    }

    @Test
    fun `reads QGIS's KML export, whose time and fields sit only in SchemaData`() {
        val kml = """
            <?xml version="1.0" encoding="utf-8" ?>
            <kml xmlns="http://www.opengis.net/kml/2.2">
            <Document id="root_doc">
            <Folder><name>points</name>
              <Placemark>
                <ExtendedData><SchemaData schemaUrl="#points">
                  <SimpleData name="time">2023/11/14 22:13:20+00</SimpleData>
                  <SimpleData name="accuracy">8.5</SimpleData>
                  <SimpleData name="altitude">520.2</SimpleData>
                  <SimpleData name="speed">1.4</SimpleData>
                </SchemaData></ExtendedData>
                <Point><coordinates>11.576124,48.137154</coordinates></Point>
              </Placemark>
            </Folder>
            </Document></kml>
        """.trimIndent()

        val result = KmlParser.parse(kml.byteInputStream(), cancelled, nowSec)
        assertEquals(0, result.invalid)
        val row = result.rows.single()
        assertEquals(1_700_000_000L, row.timestamp)
        assertEquals(48.137154, row.latitude, 1e-9)
        assertEquals(8, row.accuracy)
        assertEquals(520, row.altitude)
        assertEquals(1, row.speed)
    }

    @Test
    fun `the named altitude wins over the 0 LIBKML writes into a point's coordinates`() {
        val kml = """
            <kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark>
              <ExtendedData><SchemaData schemaUrl="#points.schema">
                <SimpleData name="time">2023-11-14T22:13:20Z</SimpleData>
                <SimpleData name="altitude">520.2</SimpleData>
              </SchemaData></ExtendedData>
              <Point><coordinates>11.576124,48.137154,0</coordinates></Point>
            </Placemark></Document></kml>
        """.trimIndent()

        assertEquals(520, KmlParser.parse(kml.byteInputStream(), cancelled, nowSec).rows.single().altitude)
    }

    @Test
    fun `a TimeStamp wins over a time in ExtendedData`() {
        val kml = """
            <kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark>
              <TimeStamp><when>2024-01-01T12:00:00Z</when></TimeStamp>
              <ExtendedData><Data name="time"><value>2023-11-14T22:13:20Z</value></Data></ExtendedData>
              <Point><coordinates>13.4,52.5</coordinates></Point>
            </Placemark></Document></kml>
        """.trimIndent()

        assertEquals(1_704_110_400L, KmlParser.parse(kml.byteInputStream(), cancelled, nowSec).rows.single().timestamp)
    }

    @Test
    fun `a time named timestamp reads as epoch seconds or as GDAL's text, which QGIS writes for a DateTime field`() {
        fun placemark(time: String) = """
            <Placemark>
              <ExtendedData><Data name="timestamp"><value>$time</value></Data></ExtendedData>
              <Point><coordinates>11.576124,48.137154</coordinates></Point>
            </Placemark>
        """
        val kml = """<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
            ${placemark("1700000000")}${placemark("2023/11/14 22:14:20+00")}
            </Document></kml>"""

        val result = KmlParser.parse(kml.byteInputStream(), cancelled, nowSec)
        assertEquals(0, result.invalid)
        assertEquals(listOf(1_700_000_000L, 1_700_000_060L), result.rows.map { it.timestamp })
    }

    @Test
    fun `a file cut off inside a placemark fails instead of reading forever`() {
        val start = "<kml><Document>"
        val placemarks = listOf(
            "<Placemark><TimeStamp><when>2024-01-01T00:00:00Z</when></TimeStamp><ExtendedData><Data name=\"speed\">" +
                "<value>1</value></Data></ExtendedData><Point><coordinates>1,2</coordinates></Point></Placemark>",
            "<Placemark><TimeSpan><begin>2024-01-01T00:00:00Z</begin></TimeSpan>" +
                "<Point><coordinates>1,2</coordinates></Point></Placemark>",
            "<Placemark><Track><when>2024-01-01T00:00:00Z</when><coord>1 2 3</coord></Track></Placemark>",
        )

        for (placemark in placemarks) {
            for (cut in cutsAfterTags(placemark)) {
                assertThrows("cut after $cut", XmlPullParserException::class.java) {
                    withinSeconds { KmlParser.parse((start + cut).byteInputStream(), cancelled, nowSec) }
                }
            }
            assertEquals(1, KmlParser.parse((start + placemark).byteInputStream(), cancelled, nowSec).rows.size)
        }
    }

    @Test
    fun `a file cut off between placemarks keeps them and says it is truncated, and a complete one does not`() {
        val start = "<kml><Document><Placemark><TimeStamp><when>2024-01-01T00:00:00Z</when></TimeStamp>" +
            "<Point><coordinates>1,2</coordinates></Point></Placemark>"
        val end = "</Document></kml>"

        for (cut in listOf("") + cutsAfterTags(end)) {
            val result = KmlParser.parse((start + cut).byteInputStream(), cancelled, nowSec)
            assertEquals("cut after $cut", 1, result.rows.size)
            assertTrue("cut after $cut", result.truncated)
        }
        assertFalse(KmlParser.parse((start + end + "\n").byteInputStream(), cancelled, nowSec).truncated)
    }
}
