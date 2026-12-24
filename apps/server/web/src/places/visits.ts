/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { placeAt } from "../../../../../packages/shared/src/stays.ts"
import { dateReader, type Point } from "../history/points.ts"
import { type Stay, timelineOf } from "../history/timeline.ts"
import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import type { TripEdit } from "../../../../../packages/shared/src/tripEdits.ts"

/** A stay of the history on its local date, with the stay before it that date, where the trip there started. */
export type HistoryStay = Stay & { date: string; before: Stay | null }

// UTC-12 is the latest zone, so no point of a local date comes after noon UTC of the next day.
const lastOf = (date: string) => Date.parse(`${date}T12:00:00Z`) / 1000 + 86_400

/**
 * Cuts the history into stays as the day view does, with the account's trip edits, one local date at a time, from
 * points that come in time order a step at a time. A date is cut only once no zone can still be on it, so a date read
 * across two steps, or one that comes back after a flight west, stays whole.
 */
export function stayCollector(edits: readonly TripEdit[] = []) {
  const stays: HistoryStay[] = []
  const open = new Map<string, Point[]>()

  function closeUntil(at: number) {
    for (const date of [...open.keys()].sort()) {
      if (lastOf(date) > at) continue
      let before: Stay | null = null
      for (const entry of timelineOf(open.get(date)!, [], edits).entries) {
        if (entry.kind !== "stay") continue
        stays.push({ ...entry, date, before })
        before = entry
      }
      open.delete(date)
    }
  }

  return {
    add(step: Point[]) {
      // One reader per step: it keeps every quarter hour it read.
      const localDate = dateReader()
      for (const point of step) {
        const date = localDate(point)
        const points = open.get(date)
        if (points) points.push(point)
        else open.set(date, [point])
      }
      if (step.length) closeUntil(step[step.length - 1].at)
    },
    done(): HistoryStay[] {
      closeUntil(Infinity)
      return stays
    }
  }
}

/** Each place's visits, newest first: the stays it names, as the history names them. */
export function visitsOf(stays: readonly HistoryStay[], places: readonly NamedPlace[]): Map<string, HistoryStay[]> {
  const visits = new Map<string, HistoryStay[]>(places.map((place) => [place.id, []]))
  for (let i = stays.length - 1; i >= 0; i--) {
    const place = placeAt(stays[i], places)
    if (place) visits.get(place.id)!.push(stays[i])
  }
  return visits
}
