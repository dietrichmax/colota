/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export type Steps = { min: number; size: (from: number) => number }

/** In the user's unit, m or ft. */
export const RADIUS_STEPS: Steps = { min: 10, size: (from) => (from < 100 ? 10 : from < 500 ? 50 : 100) }
export const MINUTE_STEPS: Steps = { min: 1, size: (from) => (from < 10 ? 1 : 5) }

/** The next multiple of the step above or below the value. */
export function stepValue(value: number, direction: "up" | "down", { size }: Steps): number {
  const step = size(direction === "up" ? value : value - 1)
  return (direction === "up" ? Math.floor(value / step) + 1 : Math.ceil(value / step) - 1) * step
}
