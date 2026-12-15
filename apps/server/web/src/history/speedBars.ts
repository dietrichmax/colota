/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { buildSpeedProfile, displaySpeeds } from "../../../../../packages/shared/src/speed.ts"
import { UNKNOWN } from "./points.ts"
import type { TrackPoint } from "./timeline.ts"

/**
 * A trip's speeds in m/s: at most `bars` bucket means over its time by the shared profile rule (none below three
 * speeds), the highest speed and whether any was worked out from time and distance.
 */
export function speedBars(points: TrackPoint[], bars: number) {
  const withSpeeds = points.map((point) => ({
    ...point,
    speed: point.point.speed === UNKNOWN ? null : point.point.speed / 100
  }))
  const { speeds, derived } = displaySpeeds(withSpeeds)
  const max = speeds.reduce<number>((highest, speed) => Math.max(highest, speed ?? 0), 0)
  return { bars: buildSpeedProfile(withSpeeds, bars), max, derived }
}
