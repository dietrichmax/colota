/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { dateReader, type Point } from "./points.ts"

/** Local dates (YYYY-MM-DD) in the trash, first and last included, and when they went there. */
export type Trashed = { from: string; to: string; trashedAt: string }

/**
 * The points outside the trash: an entry hides those whose local date in their own zone lies in its range and that
 * were recorded until it was trashed, so a trashed today fills again. The app and the phone's purge use the same rule.
 */
export function withoutTrash(points: Point[], trash: Trashed[]): Point[] {
  if (!trash.length) return points
  const entries = trash.map(({ from, to, trashedAt }) => ({
    from,
    to,
    until: Math.floor(Date.parse(trashedAt) / 1000)
  }))
  const localDate = dateReader()
  return points.filter((point) => {
    const date = localDate(point)
    return !entries.some(({ from, to, until }) => date >= from && date <= to && point.at <= until)
  })
}
