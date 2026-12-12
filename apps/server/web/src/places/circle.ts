/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

const EARTH_RADIUS_METERS = 6_371_000
const STEPS = 64

/** The ring of points `meters` from the centre, as [longitude, latitude], closed as GeoJSON wants a polygon's ring. */
export function circleOf(latitude: number, longitude: number, meters: number): [number, number][] {
  const angle = meters / EARTH_RADIUS_METERS
  const lat = (latitude * Math.PI) / 180
  const lon = (longitude * Math.PI) / 180
  const ring: [number, number][] = []
  for (let step = 0; step <= STEPS; step++) {
    const bearing = ((step % STEPS) / STEPS) * 2 * Math.PI
    const toLat = Math.asin(Math.sin(lat) * Math.cos(angle) + Math.cos(lat) * Math.sin(angle) * Math.cos(bearing))
    const toLon =
      lon +
      Math.atan2(Math.sin(bearing) * Math.sin(angle) * Math.cos(lat), Math.cos(angle) - Math.sin(lat) * Math.sin(toLat))
    ring.push([(toLon * 180) / Math.PI, (toLat * 180) / Math.PI])
  }
  return ring
}
