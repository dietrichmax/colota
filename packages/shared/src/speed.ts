/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { haversine } from "./trips.ts"
import type { TripPoint } from "./trips.ts"

/** Over a shorter span a few metres of GPS wobble read as walking pace. */
const MIN_SPAN_SECONDS = 30
/** The bound `LocationForegroundService` puts on its own worked-out speed. */
const MAX_PLAUSIBLE_SPEED_MPS = 400

export interface SpeedPoint extends TripPoint {
  speed?: number | null
}

export interface DisplaySpeeds {
  speeds: (number | null)[]
  derived: boolean
}

/** Display only: never stored, exported or uploaded. */
export function displaySpeeds(points: SpeedPoint[]): DisplaySpeeds {
  const speeds: (number | null)[] = []
  let derived = false
  let from = 0
  points.forEach((to, i) => {
    const time = to.timestamp ?? 0
    while (from + 1 < i && time - (points[from + 1].timestamp ?? 0) >= MIN_SPAN_SECONDS) from++
    if (to.speed != null) {
      speeds.push(to.speed)
      return
    }
    const seconds = time - (points[from].timestamp ?? 0)
    const speed =
      from < i && seconds >= MIN_SPAN_SECONDS
        ? haversine(points[from].latitude, points[from].longitude, to.latitude, to.longitude) / seconds
        : null
    if (speed != null && speed <= MAX_PLAUSIBLE_SPEED_MPS) {
      speeds.push(speed)
      derived = true
    } else {
      speeds.push(null)
    }
  })
  return { speeds, derived }
}

const MIN_PROFILE_SAMPLES = 3

/** Bucket means along an axis. An empty bucket sits on the line between its filled neighbours. */
export function bucketProfile(
  positions: number[],
  values: number[],
  start: number,
  span: number,
  maxBuckets: number
): number[] {
  const samples = values.length
  if (samples < MIN_PROFILE_SAMPLES) return []

  const buckets = Math.min(maxBuckets, samples)
  const sums = new Array<number>(buckets).fill(0)
  const counts = new Array<number>(buckets).fill(0)
  for (let i = 0; i < samples; i++) {
    const fraction = span > 0 ? (positions[i] - start) / span : i / (samples - 1)
    const bucket = Math.max(0, Math.min(buckets - 1, Math.round(fraction * (buckets - 1))))
    sums[bucket] += values[i]
    counts[bucket]++
  }

  const filled: number[] = []
  for (let i = 0; i < buckets; i++) if (counts[i] > 0) filled.push(i)
  const profile = new Array<number>(buckets)
  for (const i of filled) profile[i] = sums[i] / counts[i]
  profile.fill(profile[filled[0]], 0, filled[0])
  profile.fill(profile[filled[filled.length - 1]], filled[filled.length - 1] + 1)
  for (let k = 1; k < filled.length; k++) {
    const from = filled[k - 1]
    const to = filled[k]
    for (let i = from + 1; i < to; i++) {
      profile[i] = profile[from] + ((profile[to] - profile[from]) * (i - from)) / (to - from)
    }
  }
  return profile
}

export function buildSpeedProfile(locations: SpeedPoint[], maxBuckets: number): number[] {
  if (locations.length === 0) return []
  const start = locations[0].timestamp ?? 0
  const span = (locations[locations.length - 1].timestamp ?? 0) - start
  const positions: number[] = []
  const values: number[] = []
  displaySpeeds(locations).speeds.forEach((speed, i) => {
    if (speed == null) return
    positions.push(locations[i].timestamp ?? start)
    values.push(speed)
  })
  return bucketProfile(positions, values, start, span, maxBuckets)
}
