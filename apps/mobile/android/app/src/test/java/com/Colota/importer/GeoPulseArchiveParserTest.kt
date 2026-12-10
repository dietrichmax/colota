package com.Colota.importer

import com.Colota.util.AppLogger
import io.mockk.Runs
import io.mockk.every
import io.mockk.just
import io.mockk.mockkObject
import io.mockk.unmockkObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.atomic.AtomicBoolean

@RunWith(RobolectricTestRunner::class)
class GeoPulseArchiveParserTest {

    private val now = 1_800_000_000L

    @Before
    fun setUp() {
        mockkObject(AppLogger)
        every { AppLogger.i(any(), any()) } just Runs
    }

    @After
    fun tearDown() {
        unmockkObject(AppLogger)
    }

    private fun parse(vararg entries: Pair<String, String>) =
        GeoPulseArchiveParser.parse(zipArchive(*entries).inputStream(), AtomicBoolean(false), now)

    @Test
    fun `every raw GPS point arrives, and the favorites and places beside them do not`() {
        val result = parse(
            "metadata.json" to GEOPULSE_METADATA,
            "reverse-geocoding.json" to geoPulseGpsData(geoPulsePoint("2023-11-14T22:00:00Z", 48.1, 11.5)),
            "favorites.json" to """{"points":[${geoPulsePoint("2023-11-14T22:00:01Z", 48.1, 11.5)}]}""",
            "raw-gps-data.json" to geoPulseGpsData(
                geoPulsePoint("2023-11-14T22:13:20Z"),
                geoPulsePoint("2023-11-14T22:15:00Z"),
            ),
            "timeline-data.json" to "{}",
        )

        assertEquals(listOf(1_700_000_000L, 1_700_000_100L), result.rows.map { it.timestamp })
        assertEquals(0, result.invalid)
    }

    @Test
    fun `speed arrives in m per second, since GeoPulse stores km per hour`() {
        val point = geoPulsePoint("2023-11-14T22:13:20Z", extra = ""","speed":36.0""")

        val row = parse("metadata.json" to GEOPULSE_METADATA, "raw-gps-data.json" to geoPulseGpsData(point)).rows.single()

        assertEquals(10, row.speed)
    }

    @Test
    fun `a speed or battery GeoPulse could not have measured is left out rather than stored`() {
        val point = geoPulsePoint("2023-11-14T22:13:20Z", extra = ""","speed":-1.0,"battery":150.0""")

        val row = parse("metadata.json" to GEOPULSE_METADATA, "raw-gps-data.json" to geoPulseGpsData(point)).rows.single()

        assertNull(row.speed)
        assertNull(row.battery)
    }

    @Test
    fun `a point keeps its accuracy, altitude and battery, and an unknown speed stays unknown`() {
        val point = geoPulsePoint(
            "2023-11-14T22:13:20Z",
            extra = ""","accuracy":12.7,"altitude":310.4,"speed":null,"battery":77.0""",
        )

        val row = parse("metadata.json" to GEOPULSE_METADATA, "raw-gps-data.json" to geoPulseGpsData(point)).rows.single()

        assertEquals(12, row.accuracy)
        assertEquals(310, row.altitude)
        assertNull(row.speed)
        assertEquals(77, row.battery)
    }

    @Test
    fun `a point without a time or position, or with an impossible one, counts as unusable`() {
        val data = geoPulseGpsData(
            """{"id":1,"timestamp":null,"latitude":52.5,"longitude":13.4}""",
            geoPulsePoint("yesterday"),
            geoPulsePoint("2023-11-14T22:13:20Z", lat = 95.0),
            geoPulsePoint("2023-11-14T22:13:21Z"),
        )

        val result = parse("metadata.json" to GEOPULSE_METADATA, "raw-gps-data.json" to data)

        assertEquals(1, result.rows.size)
        assertEquals(3, result.invalid)
    }

    @Test
    fun `a ZIP whose metadata names another app is refused rather than read as GeoPulse`() {
        val other = """{"format":"other","version":"1.0"}"""
        assertThrows(UnsupportedFormatException::class.java) {
            parse("metadata.json" to other, "raw-gps-data.json" to geoPulseGpsData(geoPulsePoint("2023-11-14T22:13:20Z")))
        }
        assertThrows(UnsupportedFormatException::class.java) { parse("metadata.json" to "<xml/>") }
        assertThrows(UnsupportedFormatException::class.java) { parse("index.html" to "<html>") }
    }

    @Test
    fun `an export without raw GPS data reads as empty`() {
        val result = parse("metadata.json" to GEOPULSE_METADATA, "favorites.json" to "{}")

        assertEquals(0, result.rows.size)
        assertEquals(0, result.invalid)
    }

    @Test
    fun `a cancel stops the read within the points, so leaving the screen does not wait for all of them`() {
        val data = geoPulseGpsData(*Array(3) { geoPulsePoint("2023-11-14T22:13:2${it}Z") })
        val archive = zipArchive("metadata.json" to GEOPULSE_METADATA, "raw-gps-data.json" to data)
        val cancelled = AtomicBoolean(false)
        val rows = ArrayList<ImportRow>()

        assertThrows(InterruptedException::class.java) {
            GeoPulseArchiveParser.read(archive.inputStream(), cancelled, now) { rows += it; cancelled.set(true) }
        }
        assertEquals(1, rows.size)
    }
}
