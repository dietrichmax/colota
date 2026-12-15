/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { TripEdit } from "../../../../../packages/shared/src/tripEdits.ts"
import { dateReader, type Point } from "./points.ts"
import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import { placeNumbers } from "../../../../../packages/shared/src/stays.ts"
import { type Entry, type Timeline, timelineOf } from "./timeline.ts"

export type RangeDay = { date: string; timeline: Timeline; trips: number }

export type RangeDays = {
  /** Only the days with points, newest first, as in the app's summary. */
  days: RangeDay[]
  distance: number
  moving: number
  /** Every trip and stay of the range for the map, and the index in `days` of the day each one belongs to. */
  entries: Entry[]
  dayOf: number[]
}

/**
 * Cuts each day into trips on its own, so the totals add up the days as the app's summary does and a trip over
 * midnight counts in part on each day. Places count across the whole range from its oldest day, so a number means
 * the same spot on every day, on the map and beside the bars. Points must be sorted by time.
 */
export function rangeDaysOf(
  points: Point[],
  named: readonly NamedPlace[] = [],
  listEdits: readonly TripEdit[] = []
): RangeDays {
  const localDate = dateReader()
  const byDate = new Map<string, Point[]>()
  for (const point of points) {
    const date = localDate(point)
    const day = byDate.get(date)
    if (day) day.push(point)
    else byDate.set(date, [point])
  }
  const days = [...byDate]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([date, points]) => {
      const timeline = timelineOf(points, named, listEdits)
      return { date, timeline, trips: timeline.entries.filter((entry) => entry.kind === "trip").length }
    })
  const numberOf = placeNumbers()
  for (const day of days.toReversed()) {
    day.timeline.entries = day.timeline.entries.map((entry) =>
      entry.kind === "stay" ? { ...entry, place: numberOf(entry) } : entry
    )
  }
  const entries: Entry[] = []
  const dayOf: number[] = []
  days.forEach((day, index) => {
    for (const entry of day.timeline.entries) {
      entries.push(entry)
      dayOf.push(index)
    }
  })
  return {
    days,
    distance: days.reduce((sum, day) => sum + day.timeline.distance, 0),
    moving: days.reduce((sum, day) => sum + day.timeline.moving, 0),
    entries,
    dayOf
  }
}
