/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Geofence } from "../types/global"
import { flagOr, isObject, isPositive, isText, wholeFromOne } from "./setupValues"

export type ImportGeofence = Omit<Geofence, "id" | "createdAt">

const minutesOr = (value: unknown, fallback: number): number =>
  typeof value === "number" ? wholeFromOne(value) : fallback

/** The geofences of a setup link, without those that miss a name, a position or a radius. */
export function parseGeofences(raw: unknown): ImportGeofence[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((g: unknown) => {
    if (!isObject(g) || !isText(g.name) || !isPositive(g.radius)) return []
    if (typeof g.lat !== "number" || typeof g.lon !== "number") return []
    return {
      name: g.name,
      lat: g.lat,
      lon: g.lon,
      radius: g.radius,
      enabled: flagOr(g.enabled, true),
      pauseTracking: flagOr(g.pauseTracking, false),
      pauseOnWifi: flagOr(g.pauseOnWifi, false),
      pauseOnMotionless: flagOr(g.pauseOnMotionless, false),
      motionlessTimeoutMinutes: minutesOr(g.motionlessTimeoutMinutes, 10),
      heartbeatEnabled: flagOr(g.heartbeatEnabled, false),
      heartbeatIntervalMinutes: minutesOr(g.heartbeatIntervalMinutes, 15)
    }
  })
}
