package com.Colota.importer

import com.Colota.util.AppLogger
import com.Colota.util.BatteryStatus
import io.mockk.Runs
import io.mockk.every
import io.mockk.just
import io.mockk.mockkObject
import io.mockk.unmockkObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.FilterInputStream
import java.util.concurrent.atomic.AtomicBoolean

@RunWith(RobolectricTestRunner::class)
class DawarichArchiveParserTest {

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
        DawarichArchiveParser.parse(dawarichArchive(*entries).inputStream(), AtomicBoolean(false), now)

    @Test
    fun `every point of every month arrives, and the visits and places beside them do not`() {
        val result = parse(
            "manifest.json" to DAWARICH_MANIFEST,
            "places.jsonl" to dawarichPoint(1_700_000_000L, 48.1, 11.5),
            "points/2023/2023-11.jsonl" to dawarichPoint(1_700_000_100L) + "\n" + dawarichPoint(1_700_000_200L) + "\n",
            "points/2023/2023-12.jsonl" to dawarichPoint(1_702_000_000L),
            "visits.jsonl" to dawarichPoint(1_700_000_300L, 48.1, 11.5),
        )

        assertEquals(listOf(1_700_000_100L, 1_700_000_200L, 1_702_000_000L), result.rows.map { it.timestamp })
        assertEquals(0, result.invalid)
    }

    @Test
    fun `a point keeps its accuracy, altitude, bearing and battery, with the bearing sent as text`() {
        val line = dawarichPoint(1_700_000_000L, extra = ""","accuracy":12,"altitude":310,"course":"90.5","battery":77""")

        val row = parse("manifest.json" to DAWARICH_MANIFEST, "points/2023/2023-11.jsonl" to line).rows.single()

        assertEquals(52.5, row.latitude, 0.0)
        assertEquals(13.4, row.longitude, 0.0)
        assertEquals(12, row.accuracy)
        assertEquals(310, row.altitude)
        assertEquals(90.5, row.bearing!!, 0.0)
        assertEquals(77, row.battery)
    }

    @Test
    fun `speed is left out, as one archive holds km per hour from older points and m per second from newer ones`() {
        val line = dawarichPoint(1_700_000_000L, extra = ""","velocity":"36"""")

        val row = parse("manifest.json" to DAWARICH_MANIFEST, "points/2023/2023-11.jsonl" to line).rows.single()

        assertNull(row.speed)
    }

    @Test
    fun `Dawarich's battery numbers, read off a Dawarich server, land on the same states in Colota`() {
        // 0 unknown, 1 unplugged, 2 charging, 3 full, as a Dawarich server stores what its API names.
        val lines = (0..4).joinToString("\n") { dawarichPoint(1_700_000_000L + it, extra = ""","battery_status":$it""") }

        val states = parse("manifest.json" to DAWARICH_MANIFEST, "points/2023/2023-11.jsonl" to lines)
            .rows.map { it.batteryStatus }

        assertEquals(
            listOf(BatteryStatus.UNKNOWN, BatteryStatus.DISCHARGING, BatteryStatus.CHARGING, BatteryStatus.FULL, null),
            states,
        )
    }

    @Test
    fun `a point without a position or with an impossible one counts as unusable`() {
        val lines = listOf(
            """{"timestamp":1700000000,"latitude":null,"longitude":13.4}""",
            dawarichPoint(1_700_000_001L, lat = 95.0),
            dawarichPoint(1_700_000_002L),
        ).joinToString("\n")

        val result = parse("manifest.json" to DAWARICH_MANIFEST, "points/2023/2023-11.jsonl" to lines)

        assertEquals(1, result.rows.size)
        assertEquals(2, result.invalid)
    }

    @Test
    fun `a ZIP that is not a Dawarich export is refused rather than read as empty`() {
        val webApp = """{"name":"Some app","version":"1.0"}"""
        assertThrows(UnsupportedFormatException::class.java) { parse("manifest.json" to webApp, "index.html" to "<html>") }
        assertThrows(UnsupportedFormatException::class.java) { parse("manifest.json" to "<xml/>") }
        assertThrows(UnsupportedFormatException::class.java) {
            parse("points/2023/2023-11.jsonl" to dawarichPoint(1_700_000_000L))
        }
    }

    @Test
    fun `a Google Takeout ZIP is refused at its first entry, since Takeout can be many GB to inflate for nothing`() {
        assertThrows(UnsupportedFormatException::class.java) {
            parse("Takeout/Records.json" to "{}", "manifest.json" to DAWARICH_MANIFEST)
        }
    }

    @Test
    fun `an archive without points reads as empty`() {
        val result = parse("manifest.json" to DAWARICH_MANIFEST, "places.jsonl" to "")

        assertEquals(0, result.rows.size)
        assertEquals(0, result.invalid)
    }

    @Test
    fun `a cancel stops the read within a month file, so leaving the screen does not wait for the month to end`() {
        val lines = (0 until 3).joinToString("\n") { dawarichPoint(1_700_000_000L + it) }
        val archive = dawarichArchive("manifest.json" to DAWARICH_MANIFEST, "points/2023/2023-11.jsonl" to lines)
        val cancelled = AtomicBoolean(false)
        val rows = ArrayList<ImportRow>()

        assertThrows(InterruptedException::class.java) {
            DawarichArchiveParser.read(archive.inputStream(), cancelled, now) { rows += it; cancelled.set(true) }
        }
        assertEquals(1, rows.size)
    }

    @Test
    fun `a cancel stops the read inside a large entry it skips, rather than after inflating all of it`() {
        val random = java.util.Random(1)
        val large = String(CharArray(500_000) { 'a' + random.nextInt(26) })
        val archive = dawarichArchive("files/export.json" to large, "manifest.json" to DAWARICH_MANIFEST)
        val cancelled = AtomicBoolean(false)
        var reads = 0
        val input = object : FilterInputStream(archive.inputStream()) {
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                if (++reads == 3) cancelled.set(true)
                return super.read(b, off, len)
            }
        }

        assertThrows(InterruptedException::class.java) { DawarichArchiveParser.read(input, cancelled, now) {} }
        assertTrue("the read went on after the cancel: $reads reads", reads < 20)
    }
}
