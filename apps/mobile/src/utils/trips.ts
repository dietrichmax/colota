/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { bucketProfile, computeTotalDistance, haversine, splitBlockedReason as splitBlocked } from "@colota/shared"
import type { BoundaryAction, SplitBlocked } from "@colota/shared"
import type { LocationCoords } from "../types/global"
import type { TranslationKey } from "../i18n/options"

export {
  DEFAULT_GAP_SECONDS,
  boundarySplits,
  buildBoundaryOverrideMap,
  buildSpeedProfile,
  displaySpeeds,
  gapsBetweenTrips,
  segmentTrips
} from "@colota/shared"

export const TRIP_COLORS = ["#3B82F6", "#10B981", "#F59E0B", "#EF4444", "#8B5CF6", "#EC4899"]

export function getTripColor(index: number): string {
  return TRIP_COLORS[(index - 1) % TRIP_COLORS.length]
}

export const SPLIT_BLOCKED_NOT_A_TRIP: TranslationKey = "split.notATrip"
export const SPLIT_BLOCKED_ALREADY_BOUNDARY: TranslationKey = "split.alreadyBoundary"
export const SPLIT_BLOCKED_TRIP_TOO_SHORT: TranslationKey = "split.tripTooShort"
export const SPLIT_BLOCKED_TOO_SHORT: TranslationKey = "split.tooShort"

const SPLIT_BLOCKED: Record<SplitBlocked, TranslationKey> = {
  alreadyBoundary: SPLIT_BLOCKED_ALREADY_BOUNDARY,
  tripTooShort: SPLIT_BLOCKED_TRIP_TOO_SHORT,
  tooShort: SPLIT_BLOCKED_TOO_SHORT
}

/** Why a split before locations[index] would not produce two usable trips, or null if it would. */
export function splitBlockedReason(
  locations: LocationCoords[],
  index: number,
  overrides?: Map<string, BoundaryAction>,
  gapThresholdSeconds?: number
): TranslationKey | null {
  const reason = splitBlocked(locations, index, overrides, gapThresholdSeconds)
  return reason && SPLIT_BLOCKED[reason]
}

export interface TripStats {
  avgSpeed: number // m/s
  elevationGain: number // meters
  elevationLoss: number // meters
}

// Reported altitude swings up and down between consecutive fixes, so adding the raw differences
// counts each swing as both a climb and a descent and badly overstates them. The window is in
// seconds rather than samples so the amount of smoothing does not change with the fix interval.
const ELEVATION_SMOOTHING_HALF_WINDOW_SECONDS = 12
// One pass leaves a ripple behind when the noise alternates on every fix.
const ELEVATION_SMOOTHING_PASSES = 2
// Smoothing cannot fully flatten the wobble, so ignore what is left rather than accumulate it
// over thousands of points.
const ELEVATION_THRESHOLD_METERS = 1

interface AltitudeRun {
  altitudes: number[]
  /** Null when any point lacks a timestamp, which leaves the run unsmoothed. */
  timestamps: number[] | null
}

/** Runs of consecutive altitudes, broken wherever a point reports none. */
function altitudeRuns(locations: LocationCoords[]): AltitudeRun[] {
  const runs: AltitudeRun[] = []
  let altitudes: number[] = []
  let timestamps: number[] = []
  let timed = true

  const flush = () => {
    if (altitudes.length > 0) runs.push({ altitudes, timestamps: timed ? timestamps : null })
    altitudes = []
    timestamps = []
    timed = true
  }

  for (const loc of locations) {
    if (loc.altitude == null) {
      flush()
      continue
    }
    altitudes.push(loc.altitude)
    if (loc.timestamp == null) timed = false
    else timestamps.push(loc.timestamp)
  }
  flush()
  return runs
}

/**
 * Centered moving average over a fixed time window. Points with no neighbour inside the window
 * keep their own value, so sparsely sampled tracks such as imports pass through untouched.
 */
function smoothAltitudes(altitudes: number[], timestamps: number[]): number[] {
  const half = ELEVATION_SMOOTHING_HALF_WINDOW_SECONDS
  let smoothed = altitudes

  for (let pass = 0; pass < ELEVATION_SMOOTHING_PASSES; pass++) {
    const source = smoothed
    smoothed = source.map((_, i) => {
      let sum = source[i]
      let count = 1
      for (let j = i - 1; j >= 0 && timestamps[i] - timestamps[j] <= half; j--) {
        sum += source[j]
        count++
      }
      for (let j = i + 1; j < source.length && timestamps[j] - timestamps[i] <= half; j++) {
        sum += source[j]
        count++
      }
      return sum / count
    })
  }
  return smoothed
}

export function computeTripStats(locations: LocationCoords[]): TripStats {
  let elevationGain = 0
  let elevationLoss = 0

  for (const run of altitudeRuns(locations)) {
    const series = run.timestamps ? smoothAltitudes(run.altitudes, run.timestamps) : run.altitudes
    // Measure from the last altitude committed rather than the previous point, so wobble under
    // the threshold is skipped instead of being carried into the next comparison.
    let reference = series[0]
    for (let i = 1; i < series.length; i++) {
      const diff = series[i] - reference
      if (diff > ELEVATION_THRESHOLD_METERS) {
        elevationGain += diff
        reference = series[i]
      } else if (diff < -ELEVATION_THRESHOLD_METERS) {
        elevationLoss += Math.abs(diff)
        reference = series[i]
      }
    }
  }

  // Elapsed time, so stopped time counts
  let avgSpeed = 0
  if (locations.length > 1) {
    const seconds = (locations[locations.length - 1].timestamp ?? 0) - (locations[0].timestamp ?? 0)
    if (seconds > 0) avgSpeed = computeTotalDistance(locations) / seconds
  }

  return {
    avgSpeed,
    elevationGain,
    elevationLoss
  }
}

export function buildElevationProfile(locations: LocationCoords[], maxBuckets: number): number[] {
  const positions: number[] = []
  const values: number[] = []
  let travelled = 0
  locations.forEach((loc, i) => {
    if (i > 0) {
      const prev = locations[i - 1]
      travelled += haversine(prev.latitude, prev.longitude, loc.latitude, loc.longitude)
    }
    if (loc.altitude == null) return
    positions.push(travelled)
    values.push(loc.altitude)
  })
  return bucketProfile(positions, values, 0, travelled, maxBuckets)
}
