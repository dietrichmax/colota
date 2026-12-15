/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { buildSpeedProfile, displaySpeeds } from "../../../../../packages/shared/src/speed.ts"
import { UNKNOWN } from "./points.ts"
import type { TrackPoint } from "./timeline.ts"

/**
 * A trip's speeds in m/s: at most `samples` bucket means over its time by the shared profile rule (none below three
 * speeds), the highest speed, whether any was worked out from time and distance and each point's own.
 */
export function speedProfile(points: TrackPoint[], samples: number) {
  const withSpeeds = points.map((point) => ({
    ...point,
    speed: point.point.speed === UNKNOWN ? null : point.point.speed / 100
  }))
  const { speeds, derived } = displaySpeeds(withSpeeds)
  const max = speeds.reduce<number>((highest, speed) => Math.max(highest, speed ?? 0), 0)
  return { values: buildSpeedProfile(withSpeeds, samples), max, derived, speeds }
}

/** The index of the point closest to `share` of the way through the points' time, 0 the first and 1 the last. */
export function nearestIndex(points: TrackPoint[], share: number): number {
  const first = points[0].timestamp
  const time = first + (points[points.length - 1].timestamp - first) * share
  let nearest = 0
  points.forEach((point, i) => {
    if (Math.abs(point.timestamp - time) < Math.abs(points[nearest].timestamp - time)) nearest = i
  })
  return nearest
}

/** The point closest in time to sample `index` of `samples`, where `bucketProfile` puts the speeds it averages. */
export const pointAt = (points: TrackPoint[], index: number, samples: number): TrackPoint =>
  points[nearestIndex(points, index / (samples - 1))]
