/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { haversine, placeAt } from "@colota/shared"
import type { Geofence } from "../types/global"

const MIN_ZONE_RADIUS = 10
const MAX_ZONE_RADIUS = 200

/**
 * What a new place for the stay starts with: the nearest geofence of 10 to 200 m around it, or null. `minRadius` is
 * the distance from its center to the stay, which a smaller place would miss.
 */
export function placeFromZone(stay: { latitude: number; longitude: number }, zones: readonly Geofence[]) {
  const around = zones
    .filter((zone) => zone.radius >= MIN_ZONE_RADIUS && zone.radius <= MAX_ZONE_RADIUS)
    .map(({ name, lat, lon, radius }) => ({ name, latitude: lat, longitude: lon, radius }))
  const zone = placeAt(stay, around)
  // Places take whole metres only, and rounding down could leave the stay outside.
  return (
    zone && {
      ...zone,
      radius: Math.ceil(zone.radius),
      minRadius: haversine(zone.latitude, zone.longitude, stay.latitude, stay.longitude)
    }
  )
}
