/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.data

/** Runtime state keys persisted via DatabaseHelper.saveSetting/getSetting. */
object SettingsKeys {
    /** The user's intent to track, which outlives the process. Liveness is
     *  [com.Colota.service.LocationForegroundService.isStarted] - never this. */
    const val TRACKING_ENABLED = "tracking_enabled"
    const val PAUSE_ZONE_ID = "pause_zone_id"
    const val PAUSE_ZONE_NAME = "pause_zone_name"
    const val PAUSE_ZONE_WIFI_ACTIVE = "pause_zone_wifi_active"
    const val PAUSE_ZONE_MOTIONLESS_ACTIVE = "pause_zone_motionless_active"

    /** True when a low-battery (<5%) stop paused tracking - armed for charger auto-resume. */
    const val STOPPED_BY_BATTERY = "stopped_by_battery"

    /** Epoch ms of the last geofence heartbeat, so a service restart resumes the interval
     *  instead of restarting it and starving a device that respawns often. */
    const val HEARTBEAT_LAST_AT = "heartbeat_last_at"

    /** JSON of geofence id to inside, so a restart neither repeats an enter nor misses a leave.
     *  Empty while geofences are not reported; an id missing from it is unknown. */
    const val GEOFENCE_STATE = "geofence_state"
}
