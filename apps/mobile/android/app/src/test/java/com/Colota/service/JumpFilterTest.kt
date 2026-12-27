package com.Colota.service

import android.location.Location
import com.Colota.util.AppLogger
import io.mockk.Runs
import io.mockk.every
import io.mockk.just
import io.mockk.mockk
import io.mockk.mockkObject
import io.mockk.unmockkObject
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class JumpFilterTest {

    private val filter = JumpFilter()

    @Before
    fun setUp() {
        mockkObject(AppLogger)
        every { AppLogger.w(any(), any()) } just Runs
    }

    @After
    fun tearDown() {
        unmockkObject(AppLogger)
    }

    /** A fix [atSec] seconds after the anchor's stream began; a null [speed] is one the chip did not report. */
    private fun fix(atSec: Long, speed: Float? = null, accuracy: Float = 10f, time: Long = atSec * 1_000): Location = mockk {
        every { hasSpeed() } returns (speed != null)
        every { this@mockk.speed } returns (speed ?: 0f)
        every { this@mockk.accuracy } returns accuracy
        every { this@mockk.time } returns time
        every { elapsedRealtimeNanos } returns (1_000 + atSec) * 1_000_000_000
    }

    /** The last good fix, [metersAway] from every fix it is compared with. */
    private fun anchor(metersAway: Float, accuracy: Float = 10f): Location = fix(0, accuracy = accuracy).also {
        every { it.distanceTo(any()) } returns metersAway
    }

    @Test
    fun `a position far from what the chip speed allows is a jump`() {
        // 1670 m in 10 s while the chip reports standing still
        assertTrue(filter.isPositionJump(anchor(1_670f), fix(10, speed = 0f)))
    }

    @Test
    fun `fast travel the chip speed agrees with is no jump`() {
        assertFalse("cruise at 250 m/s", filter.isPositionJump(anchor(1_250f), fix(5, speed = 250f)))
        assertFalse("highway at 30 m/s", filter.isPositionJump(anchor(60f), fix(2, speed = 30f)))
    }

    @Test
    fun `GPS jitter while standing still is no jump`() {
        assertFalse(filter.isPositionJump(anchor(5f), fix(10, speed = 0f)))
    }

    @Test
    fun `a coarse anchor cannot prove a jump, or the good fixes after a Wi-Fi drop would be lost`() {
        assertFalse(filter.isPositionJump(anchor(1_100f, accuracy = 18_673f), fix(10, speed = 0f)))
    }

    @Test
    fun `without a chip speed there is no jump to prove`() {
        assertFalse(filter.isPositionJump(anchor(1_670f), fix(10)))
    }

    @Test
    fun `after a long gap only travel faster than an airliner is ruled out`() {
        // A spoofer moves the phone to another continent and reports a steady speed there
        val farAway = fix(311, speed = 56f)
        assertFalse(filter.isPositionJump(anchor(12_000_000f), farAway))
        assertTrue(filter.isImpossibleTravel(anchor(12_000_000f), farAway))

        // 50 km in 10 min, as after airplane mode
        val resumed = fix(600, speed = 0f)
        assertFalse(filter.isPositionJump(anchor(50_000f), resumed))
        assertFalse(filter.isImpossibleTravel(anchor(50_000f), resumed))
    }

    @Test
    fun `the first fix after a long-haul flight is possible`() {
        // 12,000 km in 10 h
        assertFalse(filter.isImpossibleTravel(anchor(12_000_000f), fix(36_000)))
    }

    @Test
    fun `the gap is measured by the monotonic clock, which a spoofed fix time cannot stretch`() {
        val twentyYearsMs = 20L * 365 * 24 * 3_600_000

        assertTrue(filter.isImpossibleTravel(anchor(12_000_000f), fix(30, time = twentyYearsMs)))
    }

    @Test
    fun `both fixes' accuracy counts towards the distance`() {
        // 2 km in 1 s, but one of the two only claims +-3 km
        assertFalse(filter.isImpossibleTravel(anchor(2_000f, accuracy = 3_000f), fix(1)))
        assertFalse(filter.isImpossibleTravel(anchor(2_000f), fix(1, accuracy = 3_000f)))
    }

    @Test
    fun `a long run of impossible fixes means the anchor is wrong, so the newest one passes`() {
        val wrongAnchor = anchor(12_000_000f)

        for (minute in listOf(1L, 2L, 3L, 15L)) assertTrue(filter.isImpossibleTravel(wrongAnchor, fix(minute * 60)))
        assertFalse(filter.isImpossibleTravel(wrongAnchor, fix(16 * 60)))
    }

    @Test
    fun `one far fix after a long gap is no run`() {
        val anchor = anchor(12_000_000f)

        assertTrue(filter.isImpossibleTravel(anchor, fix(20 * 60)))
        assertTrue(filter.isImpossibleTravel(anchor, fix(40 * 60)))
    }

    @Test
    fun `a plausible fix ends the run, since it confirms the anchor`() {
        val anchor = anchor(12_000_000f)
        for (minute in 1L..3L) filter.isImpossibleTravel(anchor, fix(minute * 60))
        val nearby = fix(4 * 60)
        every { anchor.distanceTo(nearby) } returns 5f
        assertFalse(filter.isImpossibleTravel(anchor, nearby))

        assertTrue(filter.isImpossibleTravel(anchor, fix(16 * 60)))
    }
}
