/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { haversine } from "./trips"
import type { TripPoint } from "./trips"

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
