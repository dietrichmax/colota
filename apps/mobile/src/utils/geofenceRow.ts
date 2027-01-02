/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Geofence } from "../types/global"
import { formatShortDistance } from "./geo"
import { t } from "../i18n/t"

/** The line under a zone's name in the list. */
export function zoneRowSub(zone: Geofence, pausedHere: boolean): string {
  const radius = formatShortDistance(zone.radius)
  const parts = pausedHere
    ? [t("zone.pausedHere"), radius]
    : [radius, t(zone.pauseTracking ? "zone.notRecorded" : "zone.recordedAsUsual")]
  // The GPS options do nothing while the zone records.
  if (zone.pauseTracking) parts.push(gpsText(zone))
  return parts.join(" · ")
}

/** What GPS does while the zone isn't recorded. */
export function gpsText({
  pauseOnWifi,
  pauseOnMotionless
}: Pick<Geofence, "pauseOnWifi" | "pauseOnMotionless">): string {
  if (pauseOnWifi && pauseOnMotionless) return t("zone.gpsOffOnWifiOrWithoutMovement")
  if (pauseOnWifi) return t("zone.gpsOffOnWifi")
  return pauseOnMotionless ? t("zone.gpsOffWithoutMovement") : t("zone.gpsStaysOn")
}
