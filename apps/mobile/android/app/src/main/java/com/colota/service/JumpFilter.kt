/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.service

import android.location.Location
import com.Colota.util.AppLogger
import com.Colota.util.geo.fixGapMs
import java.util.Locale

/** Finds fixes whose position cannot be real, judged by the last good fix before them (the anchor). */
class JumpFilter {
    /** First fix of the current run of impossible-travel rejections; null while fixes are plausible. */
    private var runStart: Location? = null
    private var rejections = 0

    /**
     * True when reaching [location] from [prev] takes more than [MAX_PLAUSIBLE_GROUND_SPEED_MPS], widened by both
     * accuracy radii. No gap is long enough to excuse that, so it covers what [isPositionJump] can't judge: a fix
     * after a long gap or without chip speed, such as a GNSS spoofer moving the phone to another continent.
     * Rejections leave [prev] as the anchor; [IMPOSSIBLE_JUMP_REANCHOR_MIN_REJECTIONS] of them over
     * [IMPOSSIBLE_JUMP_REANCHOR_MS] mean the anchor is the bad fix, so the newest one passes.
     */
    fun isImpossibleTravel(prev: Location, location: Location): Boolean {
        val gapSec = maxOf(fixGapMs(prev, location), 0L) / 1000f
        val allowance = MAX_PLAUSIBLE_GROUND_SPEED_MPS * gapSec + prev.accuracy + location.accuracy
        val distance = prev.distanceTo(location)
        if (distance <= allowance) {
            reset()
            return false
        }
        val start = runStart ?: location.also { runStart = it }
        val runMs = fixGapMs(start, location)
        if (runMs >= IMPOSSIBLE_JUMP_REANCHOR_MS && rejections >= IMPOSSIBLE_JUMP_REANCHOR_MIN_REJECTIONS) {
            AppLogger.w(TAG, "Impossible travel for ${runMs / 1000}s - re-anchoring on the newest fix")
            return false
        }
        rejections++
        AppLogger.w(TAG, "Location filtered: impossible travel ${String.format(Locale.US, "%.0f", distance)}m in ${String.format(Locale.US, "%.0f", gapSec)}s")
        return true
    }

    /**
     * True when the speed implied by the distance from [prev] far exceeds the chip's own. The two are independent
     * signals, so a large disagreement means the chip hallucinated the position.
     */
    fun isPositionJump(prev: Location, location: Location): Boolean {
        val comparable = location.hasSpeed() && prev.accuracy <= POSITION_JUMP_FILTER_MAX_REFERENCE_ACCURACY_M
        val dt = fixGapMs(prev, location)
        if (!comparable || dt !in 1000..POSITION_JUMP_FILTER_WINDOW_MS) return false
        val distance = prev.distanceTo(location)
        val implied = distance / (dt / 1000f)
        val jumped = implied > POSITION_JUMP_FILTER_MIN_IMPLIED_MPS && implied > location.speed * POSITION_JUMP_FILTER_RATIO
        if (jumped) {
            AppLogger.w(TAG, "Location filtered: implied ${String.format(Locale.US, "%.1f", implied)}m/s vs chip ${String.format(Locale.US, "%.1f", location.speed)}m/s (dist ${String.format(Locale.US, "%.1f", distance)}m, dt ${dt}ms)")
        }
        return jumped
    }

    /** Starts the impossible-travel run again. */
    fun reset() {
        runStart = null
        rejections = 0
    }

    companion object {
        private const val TAG = "JumpFilter"

        /** Stationary-jitter floor for the position-jump filter. */
        private const val POSITION_JUMP_FILTER_MIN_IMPLIED_MPS = 20f
        /** Implied speed must exceed chip-Doppler by this factor to count as a jump. */
        private const val POSITION_JUMP_FILTER_RATIO = 5f
        /** A reference coarser than this, like a cell-based probe fix after a Wi-Fi drop, cannot prove a jump. */
        private const val POSITION_JUMP_FILTER_MAX_REFERENCE_ACCURACY_M = 200f
        /** Gaps above this bypass the filter so post-resume fixes aren't dropped. */
        private const val POSITION_JUMP_FILTER_WINDOW_MS = 300_000L
        /**
         * Fastest ground speed a phone really travels: a subsonic airliner with a record jet-stream
         * tailwind reaches ~1300 km/h, so 400 m/s (1440 km/h) leaves a margin over any real trip.
         */
        const val MAX_PLAUSIBLE_GROUND_SPEED_MPS = 400f
        /** A run of impossible fixes this long means the anchor itself is wrong, so the newest fix replaces it. */
        private const val IMPOSSIBLE_JUMP_REANCHOR_MS = 15 * 60_000L
        /** Fewest rejections before a re-anchor, so one far fix after a long gap cannot replace the anchor. */
        private const val IMPOSSIBLE_JUMP_REANCHOR_MIN_REJECTIONS = 3
    }
}
