package com.Colota.data

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

/** The app and the browser segment trips with `packages/shared`; the day list counts them here, so both replay the same cases. */
@RunWith(RobolectricTestRunner::class)
class DailyStatsFixturesTest {

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val fixtures: JSONObject = generateSequence(File(System.getProperty("user.dir")).absoluteFile) { it.parentFile }
        .map { File(it, "fixtures/trips/trips.json") }
        .first { it.isFile }
        .let { JSONObject(it.readText()) }

    @After
    fun tearDown() = resetSingleton()

    @Test
    fun `the day list counts the trips of fixtures-trips and their distance`() {
        val cases = fixtures.getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val case = cases.getJSONObject(i)
            val db = freshDatabase()
            val points = case.getJSONArray("points")
            for (p in 0 until points.length()) {
                val (lat, lon, ts) = points.getJSONArray(p).let { Triple(it.getDouble(0), it.getDouble(1), it.getLong(2)) }
                db.saveLocation(latitude = lat, longitude = lon, timestamp = ts)
            }
            db.addBoundaryOverrides(case.getJSONArray("overrides").triples())
            val trips = case.getJSONArray("trips")
            val expectedDistance = (0 until trips.length()).sumOf { trips.getJSONObject(it).getDouble("distanceMeters") }

            val days = db.getDailyStats(0L, 4_102_444_800L)

            val name = case.getString("name")
            assertEquals(name, trips.length(), days.sumOf { it["tripCount"] as Int })
            assertEquals(name, expectedDistance, days.sumOf { it["distanceMeters"] as Double }, 0.01)
            db.close()
        }
    }

    private fun JSONArray.triples() = (0 until length()).map {
        getJSONArray(it).let { o -> Triple(o.getLong(0), o.getLong(1), o.getInt(2)) }
    }

    private fun freshDatabase(): DatabaseHelper {
        resetSingleton()
        context.deleteDatabase(DatabaseHelper.DATABASE_NAME)
        return DatabaseHelper.getInstance(context)
    }

    private fun resetSingleton() =
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
}
