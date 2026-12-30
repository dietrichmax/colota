package com.Colota.colotaserver.format

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The account's trip edits read and written as the browser does, so both take the same edit at each boundary. */
class TripEditListTest {

    private val edited = 1_796_081_800L

    private fun minute(n: Int) = 1_796_025_600L + n * 60L

    private fun edit(n: Int, action: Int, at: Long = edited) = ListEdit(minute(n - 1), minute(n), action, at)

    private fun json(edit: ListEdit) =
        """{"before":${edit.before},"after":${edit.after},"action":${edit.action},"at":${edit.at}}"""

    @Test
    fun `of two entries for one boundary the later edit counts, and of two in the same second the later one listed`() {
        val list = TripEditList.of(
            """{"edits":[${json(edit(74, 0, edited + 5))},${json(edit(74, 1))},${json(edit(80, 1))},""" +
                """${json(edit(80, TripEditList.RULE))}]}"""
        )!!

        assertEquals(listOf(edit(74, 0, edited + 5), edit(80, TripEditList.RULE)), list.edits)
    }

    @Test
    fun `a reader skips entries that break the format and a writer keeps them, so a newer app's entries survive`() {
        val entries = listOf(
            """{"before":${minute(10)},"after":${minute(11)},"action":3,"at":$edited}""",
            "\"not an entry\"",
            """{"before":${minute(20)},"after":${minute(20)},"action":1,"at":$edited}""",
            """{"before":${minute(29)},"after":${minute(30)},"action":1,"at":946684799}""",
            """{"before":${minute(39)},"after":${minute(40)},"action":"1","at":$edited}""",
            """{"before":${minute(49)}.0,"after":${minute(50)}.5,"action":1,"at":$edited}""",
            """{"before":${minute(59)}.0,"after":${minute(60)},"action":1.0,"at":$edited,"device":"a newer app's"}""",
            json(edit(74, 1))
        )
        val list = TripEditList.of("""{"edits":[${entries.joinToString(",")}],"note":"a newer app's field"}""")!!
        assertEquals(listOf(edit(60, 1), edit(74, 1)), list.edits)

        val undone = JSONObject(list.with(listOf(edit(74, TripEditList.RULE, edited + 60))).text())

        assertEquals("a newer app's field", undone.getString("note"))
        val kept = undone.getJSONArray("edits")
        assertEquals(entries.size, kept.length())
        assertEquals("a newer app's", kept.getJSONObject(6).getString("device"))
        assertEquals("not an entry", kept.getString(1))
        assertEquals(
            listOf(edit(60, 1), edit(74, TripEditList.RULE, edited + 60)),
            TripEditList.of(undone.toString())!!.edits
        )
    }

    @Test
    fun `a writer keeps one entry per boundary, so editing one again doesn't grow the list`() {
        var list = TripEditList.of(null)!!
        for ((i, action) in listOf(1, TripEditList.RULE, 1).withIndex()) {
            list = list.with(listOf(edit(74, action, edited + i)))
        }

        assertEquals(1, JSONObject(list.text()).getJSONArray("edits").length())
        assertEquals(listOf(edit(74, 1, edited + 2)), list.edits)
    }

    @Test
    fun `text that isn't a list of edits is no list, so nothing writes over it`() {
        assertNull(TripEditList.of("""{"places":[]}"""))
        assertNull(TripEditList.of("""{"edits":{}}"""))
        assertNull(TripEditList.of("[]"))
        assertNull(TripEditList.of("not json"))
        // Android's parser reads both, the browser neither.
        assertNull(TripEditList.of("""{"edits":[]} x"""))
        assertNull(TripEditList.of("{'edits':[]}"))
        assertEquals(emptyList<ListEdit>(), TripEditList.of(null)!!.edits)
    }
}
