/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.service

import com.Colota.data.ProfileHelper

/** The average speeds the speed profiles are judged on, over the last [ProfileConstants.SPEED_BUFFER_SIZE] speeds. */
class ProfileSpeeds(private val profileHelper: ProfileHelper) {
    /** The Tracking & sync filter, null while off; a speed profile looser than it judges on [looserSpeeds]. */
    var globalThreshold: Float? = null

    private val speeds = ArrayDeque<Float>()
    // By profile id, for the profiles looserThreshold names.
    private val looserSpeeds = HashMap<Int, ArrayDeque<Float>>()

    /** Takes the speed of a fix the global filter passes. */
    fun onFix(accuracy: Float, speed: Float) {
        pushLooser(looserProfilesTaking(accuracy), speed)
        push(speeds, speed)
    }

    /**
     * Takes the chip speed of a fix the global filter drops, for the looser profiles whose own filter accepts it.
     * False when there are none.
     */
    fun onLooserFix(accuracy: Float, chipSpeed: Float): Boolean {
        val looser = looserProfilesTaking(accuracy)
        if (looser.isEmpty()) return false
        pushLooser(looser, chipSpeed)
        return true
    }

    fun averageFor(profile: ProfileHelper.CachedProfile): Float? {
        val looser = looserThreshold(profile) != null
        // An active profile that just became looser has no speeds of its own yet and must not drop out for it.
        val judged = looserSpeeds[profile.id].takeIf { looser } ?: speeds
        if (judged.isEmpty()) return null
        return judged.average().toFloat()
    }

    fun clear() {
        speeds.clear()
        looserSpeeds.clear()
    }

    private fun looserProfilesTaking(accuracy: Float): List<ProfileHelper.CachedProfile> =
        profileHelper.getEnabledProfiles().filter { profile -> looserThreshold(profile)?.let { accuracy <= it } == true }

    /**
     * A new buffer starts with the global speeds. Drops the speeds of profiles no longer looser, so they never come
     * back after an edit.
     */
    private fun pushLooser(looser: List<ProfileHelper.CachedProfile>, speed: Float) {
        val looserIds = profileHelper.getEnabledProfiles().filter { looserThreshold(it) != null }.mapTo(HashSet()) { it.id }
        looserSpeeds.keys.retainAll(looserIds)
        looser.forEach { push(looserSpeeds.getOrPut(it.id) { ArrayDeque(speeds) }, speed) }
    }

    /** A speed profile's own filter where it is looser than the global one, else null. */
    private fun looserThreshold(profile: ProfileHelper.CachedProfile): Float? {
        if (profile.conditionType != ProfileConstants.CONDITION_SPEED_ABOVE &&
            profile.conditionType != ProfileConstants.CONDITION_SPEED_BELOW) return null
        val global = globalThreshold ?: return null
        return profile.accuracyThreshold?.takeIf { it > global }
    }

    private fun push(buffer: ArrayDeque<Float>, speed: Float) {
        if (buffer.size >= ProfileConstants.SPEED_BUFFER_SIZE) buffer.removeFirst()
        buffer.addLast(speed)
    }
}
