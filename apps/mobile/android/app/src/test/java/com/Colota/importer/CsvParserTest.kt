/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.atomic.AtomicBoolean

@RunWith(RobolectricTestRunner::class)
class CsvParserTest {

    private val cancelled = AtomicBoolean(false)
    private val nowSec = 1_750_000_000L

    @Test
    fun `parses Colota CSV export header order`() {
        val csv = """
            id,timestamp,iso_time,latitude,longitude,accuracy,altitude,speed,battery
            0,1704110400,2024-01-01T12:00:00.000Z,52.5,13.4,5,30,2,80
        """.trimIndent()

        val result = CsvParser.parse(csv.byteInputStream(), cancelled, nowSec)
        assertEquals(0, result.invalid)
        assertEquals(1, result.rows.size)
        val row = result.rows[0]
        assertEquals(52.5, row.latitude, 1e-9)
        assertEquals(13.4, row.longitude, 1e-9)
        assertEquals(1_704_110_400L, row.timestamp)
        assertEquals(5, row.accuracy)
        assertEquals(30, row.altitude)
        assertEquals(2, row.speed)
        assertEquals(80, row.battery)
    }

    @Test
    fun `accepts foreign column order via header lookup`() {
        val csv = """
            time,lat,lon,acc
            2024-01-01T12:00:00Z,52.5,13.4,7
        """.trimIndent()

        val result = CsvParser.parse(csv.byteInputStream(), cancelled, nowSec)
        assertEquals(1, result.rows.size)
        assertEquals(7, result.rows[0].accuracy)
    }

    @Test
    fun `falls back from numeric timestamp to ISO when numeric is blank`() {
        val csv = """
            timestamp,iso_time,latitude,longitude
            ,2024-01-01T12:00:00Z,52.5,13.4
        """.trimIndent()

        val result = CsvParser.parse(csv.byteInputStream(), cancelled, nowSec)
        assertEquals(1, result.rows.size)
        assertEquals(1_704_110_400L, result.rows[0].timestamp)
    }

    @Test
    fun `rejects header missing required columns`() {
        val csv = """
            id,name,description
            0,foo,bar
        """.trimIndent()

        try {
            CsvParser.parse(csv.byteInputStream(), cancelled, nowSec)
        } catch (e: UnsupportedFormatException) {
            assertTrue(e.message?.contains("latitude") == true)
            return
        }
        throw AssertionError("expected UnsupportedFormatException for missing required columns")
    }

    @Test
    fun `drops malformed rows but continues parsing`() {
        val csv = """
            timestamp,latitude,longitude
            1704110400,52.5,13.4
            ,,
            1704110500,52.6,13.5
        """.trimIndent()

        val result = CsvParser.parse(csv.byteInputStream(), cancelled, nowSec)
        assertEquals(2, result.rows.size)
        assertEquals(1, result.invalid)
    }

    @Test
    fun `skips blank lines without counting them as invalid`() {
        val csv = """
            timestamp,latitude,longitude
            1704110400,52.5,13.4

            1704110500,52.6,13.5
        """.trimIndent()

        val result = CsvParser.parse(csv.byteInputStream(), cancelled, nowSec)
        assertEquals(2, result.rows.size)
        assertEquals(0, result.invalid)
    }

    @Test
    fun `splitCsvLine strips surrounding double quotes`() {
        val parts = CsvParser.splitCsvLine("\"a\",b,\"c\"")
        assertEquals(listOf("a", "b", "c"), parts)
    }

    @Test
    fun `splitCsvLine reads a doubled quote inside a quoted field as one quote`() {
        assertEquals(listOf("say \"hi\"", "b"), CsvParser.splitCsvLine("\"say \"\"hi\"\"\",b"))
    }

    @Test
    fun `a quoted field with commas keeps the columns after it in place`() {
        val csv = """
            name,timestamp,latitude,longitude
            "Foo, Bar",1704110400,52.5,13.4
        """.trimIndent()

        val row = CsvParser.parse(csv.byteInputStream(), cancelled, nowSec).rows.single()
        assertEquals(1_704_110_400L, row.timestamp)
        assertEquals(52.5, row.latitude, 1e-9)
        assertEquals(13.4, row.longitude, 1e-9)
    }

    @Test
    fun `a quote left open drops its row, since its columns can't be told apart`() {
        val csv = """
            name,timestamp,latitude,longitude
            "Foo,1704110400,52.5,13.4
            Clean,1704110500,52.6,13.5
        """.trimIndent()

        val result = CsvParser.parse(csv.byteInputStream(), cancelled, nowSec)
        assertEquals(1, result.invalid)
        assertEquals(1_704_110_500L, result.rows.single().timestamp)
    }

    @Test
    fun `reads a recorder export with tst before isotst, cog and a quoted address, but not vel, whose unit differs between apps`() {
        val csv = """
            _type,acc,alt,batt,cog,lat,lon,tid,tst,vel,isotst,"addr"
            location,12.000000,34,80,270,52.500000,13.400000,ph,1704110400,36,2024-01-01T12:00:05Z,"E40, 01156 Dresden, Germany"
        """.trimIndent()

        val result = CsvParser.parse(csv.byteInputStream(), cancelled, nowSec)
        assertEquals(0, result.invalid)
        val row = result.rows.single()
        assertEquals(1_704_110_400L, row.timestamp)
        assertEquals(12, row.accuracy)
        assertEquals(34, row.altitude)
        assertEquals(80, row.battery)
        assertEquals(270.0, row.bearing!!, 1e-9)
        assertNull(row.speed)
    }

    @Test
    fun `a quoted note over two lines keeps its point and the one after it, as Colota's own export writes them`() {
        val csv = "timestamp,latitude,longitude,note\n" +
            "1704110400,52.5,13.4,\"first line\n" +
            "second line\"\n" +
            "1704110500,52.6,13.5,\n"

        val result = CsvParser.parse(csv.byteInputStream(), cancelled, nowSec)
        assertEquals(0, result.invalid)
        assertEquals(listOf(1_704_110_400L, 1_704_110_500L), result.rows.map { it.timestamp })
    }

    @Test
    fun `a header after a byte order mark still finds its first column, as a spreadsheet's UTF-8 CSV starts`() {
        val csv = "\uFEFFlatitude,longitude,time\n52.5,13.4,2024-01-01T12:00:00Z\n"

        assertEquals(1_704_110_400L, CsvParser.parse(csv.byteInputStream(), cancelled, nowSec).rows.single().timestamp)
    }

    @Test
    fun `isotst is a time column when a file has no tst`() {
        val csv = """
            lat,lon,isotst
            52.5,13.4,2024-01-01T12:00:00Z
        """.trimIndent()

        assertEquals(1_704_110_400L, CsvParser.parse(csv.byteInputStream(), cancelled, nowSec).rows.single().timestamp)
    }

    @Test
    fun `parseHeader maps aliases to canonical indices`() {
        val cols = CsvParser.parseHeader("ts,lat,lng,velocity,ele")
        assertEquals(0, cols.tsNumeric)
        assertEquals(1, cols.lat)
        assertEquals(2, cols.lon)
        assertEquals(3, cols.speed)
        assertEquals(4, cols.altitude)
    }

    @Test
    fun `cancellation flag interrupts parse`() {
        val csv = buildString {
            append("timestamp,latitude,longitude\n")
            for (i in 0 until 1000) append("1704110${400 + i},52.5,13.4\n")
        }
        try {
            CsvParser.parse(csv.byteInputStream(), AtomicBoolean(true), nowSec)
        } catch (_: InterruptedException) {
            return
        }
        throw AssertionError("expected InterruptedException")
    }

    @Test
    fun `reads QGIS's CSV export, its coordinates as X and Y and its time in GDAL's form`() {
        val csv = """
            X,Y,time,accuracy,altitude,speed,bearing,battery,battery_status,note
            11.576124,48.137154,2023/11/14 22:13:20+00,8.5,520.2,1.4,270.5,91,Charging,
        """.trimIndent()

        val result = CsvParser.parse(csv.byteInputStream(), cancelled, nowSec)
        assertEquals(0, result.invalid)
        val row = result.rows.single()
        assertEquals(48.137154, row.latitude, 1e-9)
        assertEquals(11.576124, row.longitude, 1e-9)
        assertEquals(1_700_000_000L, row.timestamp)
        assertEquals(8, row.accuracy)
        assertEquals(520, row.altitude)
        assertEquals(270.5, row.bearing!!, 1e-9)
        assertEquals(91, row.battery)
    }

    @Test
    fun `X and Y give way to latitude and longitude, since QGIS writes X and Y in the layer's projection`() {
        val csv = """
            X,Y,latitude,longitude,time
            691300.5,5334400.2,48.137154,11.576124,2023-11-14T22:13:20Z
        """.trimIndent()

        val row = CsvParser.parse(csv.byteInputStream(), cancelled, nowSec).rows.single()
        assertEquals(48.137154, row.latitude, 1e-9)
        assertEquals(11.576124, row.longitude, 1e-9)
    }

    @Test
    fun `X and Y count as a position only in the first two columns, where GDAL writes them, not in a sensor or touch log`() {
        for (header in listOf("time,x,y,z", "timestamp,X,Y")) {
            val csv = "$header\n1700000000,120,45,0"
            try {
                CsvParser.parse(csv.byteInputStream(), cancelled, nowSec)
                throw AssertionError("expected UnsupportedFormatException for $header")
            } catch (_: UnsupportedFormatException) {
            }
        }
    }

    @Test
    fun `a QGIS DateTime field named timestamp holds GDAL's text time`() {
        val csv = "X,Y,timestamp\n11.576124,48.137154,2023/11/14 22:13:20+00"

        assertEquals(1_700_000_000L, CsvParser.parse(csv.byteInputStream(), cancelled, nowSec).rows.single().timestamp)
    }

    @Test
    fun `GeoPulse's velocity arrives in m per second, while another CSV's velocity is taken as m per second already`() {
        val geoPulse = """
            timestamp,latitude,longitude,accuracy,velocity,altitude,battery,device_id,source_type
            2024-01-01T12:00:00Z,52.5,13.4,5,36.0,30,80,phone,COLOTA
        """.trimIndent()
        val other = """
            timestamp,latitude,longitude,velocity
            2024-01-01T12:00:00Z,52.5,13.4,36.0
        """.trimIndent()

        assertEquals(10, CsvParser.parse(geoPulse.byteInputStream(), cancelled, nowSec).rows.single().speed)
        assertEquals(36, CsvParser.parse(other.byteInputStream(), cancelled, nowSec).rows.single().speed)
    }

    @Test
    fun `only GeoPulse's velocity column is km per hour, so a speed column beside a source_type stays m per second`() {
        val csv = """
            timestamp,latitude,longitude,speed,source_type
            2024-01-01T12:00:00Z,52.5,13.4,36.0,gps
        """.trimIndent()

        assertEquals(36, CsvParser.parse(csv.byteInputStream(), cancelled, nowSec).rows.single().speed)
    }
}
