package com.Colota.colotaserver.format

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDate

/** The rules of `apps/server/FORMATS.md` (Trash), read as `contentOf` in `web/src/history/trash.ts` reads them. */
class TrashContentTest {

    private fun days(from: String, to: String, points: String = "1") =
        TrashContent.of("""{"kind":"days","from":"$from","to":"$to","points":$points}""")

    private fun times(ranges: String, kind: String = "\"trip\"", zone: String = "\"UTC\"", points: String = "1") =
        TrashContent.of("""{"kind":$kind,"zone":$zone,"ranges":$ranges,"points":$points}""")

    @Test
    fun `dates are real dates in order, or they would hide other days than the browser shows`() {
        val read = days("2026-11-30", "2026-12-01") as TrashContent.Days
        assertEquals(LocalDate.of(2026, 11, 30) to LocalDate.of(2026, 12, 1), read.from to read.to)
        val broken = listOf(
            "2026-02-30" to "2026-03-01", "2026-12-02" to "2026-12-01", "2026-1-1" to "2026-12-01",
            "2026-11-30" to "+12026-12-01", "2026-11-30" to ""
        )
        for ((from, to) in broken) assertNull("$from to $to", days(from, to))
    }

    @Test
    fun `times keep every range in any order, whole numbers as JavaScript reads them`() {
        val read = times("[[20,30.0],[1e1,10],[0,8640000000000]]") as TrashContent.Times
        assertEquals(listOf(20L..30L, 10L..10L, 0L..8_640_000_000_000L), read.ranges)
        assertEquals(500, (times(List(500) { "[$it,$it]" }.toString()) as TrashContent.Times).ranges.size)
    }

    @Test
    fun `an entry with one broken range hides nothing, not even its valid ranges`() {
        val broken = listOf(
            "[]", "[[2,1]]", "[[-1,1]]", "[[1]]", "[[1,2,3]]", "[[1.5,2]]", "[[\"1\",2]]", "[[1,null]]", "[1,2]",
            "[[1,8640000000001]]", "null", "{}", "[[5,6],[2,1]]", List(501) { "[$it,$it]" }.toString()
        )
        for (ranges in broken) assertNull(ranges.take(40), times(ranges))
    }

    @Test
    fun `a kind from a newer browser hides its times as a span does`() {
        for (kind in listOf("\"place\"", "null", "7")) assertNotNull(kind, times("[[1,2]]", kind = kind))
        assertNull(TrashContent.of("""{"kind":"place","from":"2026-11-30","to":"2026-11-30","points":1}"""))
    }

    @Test
    fun `an entry without a zone or a count of its points breaks the format`() {
        for (zone in listOf("null", "1")) assertNull(times("[[1,2]]", zone = zone))
        for (points in listOf("null", "-1", "1.5", "\"1\"")) {
            assertNull(points, times("[[1,2]]", points = points))
            assertNull(points, days("2026-11-30", "2026-11-30", points))
        }
        for (text in listOf("", "[]", "null", "not JSON")) assertNull(text, TrashContent.of(text))
    }

    @Test
    fun `an entry the browser can't parse hides nothing here either, or the two would show different points`() {
        val entry = """{"kind":"days","from":"2026-11-30","to":"2026-11-30","points":1}"""
        assertNotNull(TrashContent.of(entry))
        for (text in listOf("$entry x", entry.replace('"', '\''))) assertNull(text, TrashContent.of(text))
    }
}
