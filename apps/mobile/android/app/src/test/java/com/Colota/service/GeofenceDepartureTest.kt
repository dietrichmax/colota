package com.Colota.service

import android.location.Location
import io.mockk.every
import io.mockk.mockk
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class GeofenceDepartureTest {

    private val departure = GeofenceDeparture()

    private fun fix(metersOut: Double, time: Long, accuracy: Float = 20f, elapsedMs: Long = time): Location = mockk {
        every { latitude } returns 52.52 + metersOut / 111_195
        every { longitude } returns 13.405
        every { this@mockk.accuracy } returns accuracy
        every { this@mockk.time } returns time
        every { elapsedRealtimeNanos } returns elapsedMs * 1_000_000
    }

    private fun evaluate(location: Location) = departure.evaluate(location, lat = 52.52, lon = 13.405, radius = 100.0)

    @Test
    fun `the second fix outside confirms the departure and hands back the first`() {
        val first = fix(200.0, time = 1_000)

        assertNull(evaluate(first))
        assertSame(first, evaluate(fix(300.0, time = 2_000)))
    }

    @Test
    fun `a fix within radius plus accuracy starts the count again`() {
        evaluate(fix(200.0, time = 1_000))

        assertNull(evaluate(fix(110.0, time = 2_000)))
        assertNull(evaluate(fix(200.0, time = 3_000)))
    }

    @Test
    fun `the same fix delivered twice counts once, also when a chip replays it with a new time`() {
        evaluate(fix(200.0, time = 1_000))

        assertNull(evaluate(fix(200.0, time = 1_000)))
        assertNull(evaluate(fix(200.0, time = 61_000, elapsedMs = 1_000)))
        assertNotNull(evaluate(fix(200.0, time = 2_000)))
    }

    @Test
    fun `coarse fixes count once they are further out than their error, so bad reception cannot hold a pause`() {
        evaluate(fix(4_000.0, time = 1_000, accuracy = 3_000f))

        assertNotNull(evaluate(fix(5_000.0, time = 2_000, accuracy = 3_000f)))
    }
}
