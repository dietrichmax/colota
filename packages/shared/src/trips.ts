/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/**
 * The trip rule the app, its Kotlin daily stats and the browser share. `fixtures/trips` pins it on every side:
 * a change here that leaves one side behind fails that side's test.
 */

const EARTH_RADIUS_METERS = 6_371_000

/** Haversine formula - mirrors util/geo/Geo.kt */
export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2
  return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/** Sum of Haversine distances between consecutive points, in meters. */
export function computeTotalDistance(locations: { latitude: number; longitude: number }[]): number {
  let total = 0
  for (let i = 1; i < locations.length; i++) {
    total += haversine(
      locations[i - 1].latitude,
      locations[i - 1].longitude,
      locations[i].latitude,
      locations[i].longitude
    )
  }
  return total
}

export interface TripPoint {
  latitude: number
  longitude: number
  timestamp?: number
}

export interface Trip<T extends TripPoint = TripPoint> {
  index: number
  locations: T[]
  startTime: number // Unix seconds
  endTime: number // Unix seconds
  distance: number // meters
  locationCount: number
  startIndex: number // offset into the day's location array
}

/** Suppress the automatic split at this gap. */
export const BOUNDARY_ACTION_MERGE = 0
/** Force a split at this gap regardless of its duration. */
export const BOUNDARY_ACTION_SPLIT = 1

export type BoundaryAction = typeof BOUNDARY_ACTION_MERGE | typeof BOUNDARY_ACTION_SPLIT

/**
 * A manual trip boundary edit, keyed by the timestamps either side of the gap rather than by row
 * id, so deleting a location leaves it harmless instead of dangling.
 */
export interface TripBoundaryOverride {
  before_timestamp: number
  after_timestamp: number
  action: BoundaryAction
}

export const DEFAULT_GAP_SECONDS = 900 // 15 minutes
// Total distance is no use here - stationary fixes accumulate it without moving
const MIN_TRIP_EXTENT_METERS = 100 // bbox diagonal

/** Identifies a boundary by the timestamps of the two locations either side of it. */
function boundaryKey(beforeTs: number, afterTs: number): string {
  return `${beforeTs}:${afterTs}`
}

export function buildBoundaryOverrideMap(overrides: TripBoundaryOverride[]): Map<string, BoundaryAction> {
  return new Map(overrides.map((o) => [boundaryKey(o.before_timestamp, o.after_timestamp), o.action]))
}

/**
 * Whether a new trip starts between these two consecutive points. A manual override wins over
 * the gap threshold in both directions. This is the single definition of a trip boundary:
 * segmentTrips applies it, and the merge and split call sites use it to work out which
 * boundaries are worth writing at all.
 */
export function boundarySplits(
  beforeTs: number,
  afterTs: number,
  overrides?: Map<string, BoundaryAction>,
  gapThresholdSeconds: number = DEFAULT_GAP_SECONDS
): boolean {
  const override = overrides?.get(boundaryKey(beforeTs, afterTs))
  if (override !== undefined) return override === BOUNDARY_ACTION_SPLIT
  return afterTs - beforeTs >= gapThresholdSeconds
}

/**
 * Segments a chronologically-sorted array of locations into trips.
 * A new trip starts when the time gap between consecutive points exceeds gapThresholdSeconds,
 * unless the user has manually overridden that boundary.
 */
export function segmentTrips<T extends TripPoint>(
  locations: T[],
  gapThresholdSeconds: number = DEFAULT_GAP_SECONDS,
  overrides?: Map<string, BoundaryAction>
): Trip<T>[] {
  if (locations.length === 0) return []

  // Kept alongside the trip rather than on it: only the extent filter below cares.
  const segments: { trip: Trip<T>; forced: boolean }[] = []
  let startIndex = 0
  let startForced = false
  let currentTripLocations: T[] = [locations[0]]

  for (let i = 1; i < locations.length; i++) {
    const prevTs = locations[i - 1].timestamp ?? 0
    const currTs = locations[i].timestamp ?? 0
    const forcedSplit = overrides?.get(boundaryKey(prevTs, currTs)) === BOUNDARY_ACTION_SPLIT

    if (boundarySplits(prevTs, currTs, overrides, gapThresholdSeconds)) {
      segments.push({ trip: buildTrip(currentTripLocations, startIndex), forced: startForced || forcedSplit })
      startIndex = i
      startForced = forcedSplit
      currentTripLocations = [locations[i]]
    } else {
      currentTripLocations.push(locations[i])
    }
  }

  if (currentTripLocations.length > 0) {
    segments.push({ trip: buildTrip(currentTripLocations, startIndex), forced: startForced })
  }

  // Drops stray fixes during long stops as well as stationary runs. A manually split trip is exempt,
  // so an explicit edit never looks like it did nothing. The exemption stops at one point: a split
  // stays legal after the points around it are deleted, and a lone point is not a trip.
  const filtered = segments.filter(
    (s) => (s.forced && s.trip.locations.length >= 2) || trackExtent(s.trip.locations) >= MIN_TRIP_EXTENT_METERS
  )
  // Re-index after filtering
  return filtered.map((s, i) => ({ ...s.trip, index: i + 1 }))
}

/** Bounding box diagonal, in meters. */
function trackExtent(locations: TripPoint[]): number {
  if (locations.length === 0) return 0
  let minLat = locations[0].latitude
  let maxLat = locations[0].latitude
  let minLon = locations[0].longitude
  let maxLon = locations[0].longitude
  for (const loc of locations) {
    if (loc.latitude < minLat) minLat = loc.latitude
    if (loc.latitude > maxLat) maxLat = loc.latitude
    if (loc.longitude < minLon) minLon = loc.longitude
    if (loc.longitude > maxLon) maxLon = loc.longitude
  }
  return haversine(minLat, minLon, maxLat, maxLon)
}

function buildTrip<T extends TripPoint>(locations: T[], startIndex: number): Trip<T> {
  return {
    index: 0,
    locations,
    startTime: locations[0].timestamp ?? 0,
    endTime: locations[locations.length - 1].timestamp ?? 0,
    distance: computeTotalDistance(locations),
    locationCount: locations.length,
    startIndex
  }
}
