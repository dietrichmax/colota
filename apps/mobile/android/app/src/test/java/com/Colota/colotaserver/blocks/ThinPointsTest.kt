package com.Colota.colotaserver.blocks

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** The phone thins a day's summary and the browser reads it by the same rule, so both replay `fixtures/thin`. */
class ThinPointsTest {

    private val fixtures = generateSequence(File(System.getProperty("user.dir")).absoluteFile) { it.parentFile }
        .map { File(it, "fixtures/thin/thin.json") }
        .first { it.isFile }
        .let { JSONObject(it.readText()) }

    @Test
    fun `the phone keeps exactly the points fixtures-thin keeps, with their counts and paths`() {
        val cases = fixtures.getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val case = cases.getJSONObject(i)
            val rows = case.getJSONArray("points").let { a -> List(a.length()) { a.getJSONArray(it) } }
            val points = rows.map { ThinPoints.Point(it.getInt(0) / 1e7, it.getInt(1) / 1e7, it.getLong(2)) }
            val kept = case.getJSONArray("kept").let { a ->
                List(a.length()) { a.getJSONArray(it).let { k -> ThinPoints.Kept(k.getInt(0), k.getInt(1), k.getInt(2)) } }
            }

            val splits = case.optJSONArray("splits")?.let { a -> List(a.length()) { a.getInt(it) }.toSet() }.orEmpty()

            assertEquals(case.getString("name"), kept, ThinPoints.thin(points, { rows[it].getString(3) }, { it in splits }))
        }
    }
}
