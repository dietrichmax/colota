/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { haversine } from "../../../../../packages/shared/src/trips.ts"
import { dateReader, type Point } from "./points.ts"
import type { NamedPlace } from "../places/placeList.ts"
import { type Entry, SAME_PLACE_METERS, type Timeline, timelineOf } from "./timeline.ts"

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
export function rangeDaysOf(points: Point[], named: readonly NamedPlace[] = []): RangeDays {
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
      const timeline = timelineOf(points, named)
      return { date, timeline, trips: timeline.entries.filter((entry) => entry.kind === "trip").length }
    })
  numberPlaces(days.toReversed())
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

/** A stay within 100 m of a place's first stay takes its number, as the day view counts them. */
function numberPlaces(oldestFirst: RangeDay[]) {
  const places: { latitude: number; longitude: number }[] = []
  for (const day of oldestFirst) {
    day.timeline.entries = day.timeline.entries.map((entry) => {
      if (entry.kind !== "stay") return entry
      const known = places.findIndex(
        (at) => haversine(at.latitude, at.longitude, entry.latitude, entry.longitude) <= SAME_PLACE_METERS
      )
      return { ...entry, place: known < 0 ? places.push(entry) : known + 1 }
    })
  }
}
