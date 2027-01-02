/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.service

import android.location.Location
import com.Colota.location.LocationAccuracy
import com.Colota.util.AppLogger

/** Decides from the fixes, never from a timer, whether the device is stationary. */
class StationaryDetector(private val onChanged: ((stationary: Boolean) -> Unit)?) {
    var isStationary = false
        private set
    // The current still run, timed by location.time.
    private var runStartedAtMs = 0L
    private var lastSampleAtMs = 0L
    private var lastSampleGapMs = 0L

    /** Only the fix that completes the [windowMs] of stillness can conclude it; a stopped stream never does. */
    fun onFix(location: Location, accuracyMode: LocationAccuracy, windowMs: Long) {
        val sampleAtMs = location.time
        val gapMs = if (lastSampleAtMs == 0L) -1L else sampleAtMs - lastSampleAtMs
        val previousGapMs = lastSampleGapMs
        lastSampleAtMs = sampleAtMs
        if (gapMs >= 0) lastSampleGapMs = gapMs

        val speed = if (location.hasSpeed()) {
            location.speed
        } else if (accuracyMode == LocationAccuracy.HIGH) {
            // Under High, GNSS fixes carry speed, so an absent one reads as stillness.
            0f
        } else {
            // Balanced hands us speed-less network fixes, and a missing speed is not proof of stillness.
            // A derived speed from `applySpeedFallback()` sets `hasSpeed()` first, so only a
            // genuinely speed-less fix reaches this branch.
            return
        }

        if (speed >= ProfileConstants.STATIONARY_SPEED_THRESHOLD) {
            runStartedAtMs = 0L
            if (isStationary) {
                isStationary = false
                onChanged?.invoke(false)
                AppLogger.d(TAG, "Device no longer stationary (speed=${String.format("%.1f", speed)}m/s)")
            }
            return
        }

        if (isStationary) return

        if (runStartedAtMs == 0L || !runSurvivesGap(gapMs, previousGapMs)) {
            if (runStartedAtMs != 0L) AppLogger.d(TAG, "Stationary run restarted: ${gapMs}ms without a fix")
            runStartedAtMs = sampleAtMs
        }

        val stillForMs = sampleAtMs - runStartedAtMs
        if (stillForMs < windowMs) return

        isStationary = true
        onChanged?.invoke(true)
        AppLogger.d(TAG, "Device stationary (speed below threshold for ${stillForMs / 1000}s)")
    }

    /** Ends the stationary state when the motion sensor fires. False when the device wasn't stationary. */
    fun onMotion(): Boolean {
        if (!isStationary) return false
        // Or the next still fix re-activates from the run this verdict already spent.
        runStartedAtMs = 0L
        isStationary = false
        onChanged?.invoke(false)
        AppLogger.d(TAG, "Motion detected - device no longer stationary")
        return true
    }

    /**
     * A gap is unobserved time, not stillness. The tolerance scales with the run's own spacing, and
     * deliberately not with the window: a long window must not make a long blackout count as stillness.
     */
    private fun runSurvivesGap(gapMs: Long, previousGapMs: Long): Boolean {
        if (gapMs < 0) return false
        val tolerance = maxOf(
            ProfileConstants.STATIONARY_MIN_GAP_TOLERANCE_MS,
            previousGapMs * ProfileConstants.STATIONARY_GAP_TOLERANCE_FACTOR
        )
        return gapMs <= minOf(tolerance, ProfileConstants.STATIONARY_MAX_GAP_TOLERANCE_MS)
    }

    companion object {
        private const val TAG = "StationaryDetector"
    }
}
