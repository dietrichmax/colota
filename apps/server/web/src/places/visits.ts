/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { placeAt, placeNumbers } from "../../../../../packages/shared/src/stays.ts"
import { dateReader, type Point } from "../history/points.ts"
import { type Stay, timelineOf } from "../history/timeline.ts"
import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import type { TripEdit } from "../../../../../packages/shared/src/tripEdits.ts"

/** A stay of the history on its local date. */
export type HistoryStay = Stay & { date: string }

/** A stay at a named place, with the stay before it that date, where the trip there started. */
export type Visit = HistoryStay & { before: Stay | null }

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
      for (const entry of timelineOf(open.get(date)!, [], edits).entries) {
        if (entry.kind === "stay") stays.push({ ...entry, date })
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

/** Each place's visits, newest first: the stays it names, and the ones before them, as the history names them. */
export function visitsOf(stays: readonly HistoryStay[], places: readonly NamedPlace[]): Map<string, Visit[]> {
  const visits = new Map<string, Visit[]>(places.map((place) => [place.id, []]))
  let last: Visit | null = null
  let numberOf = placeNumbers()
  for (const stay of stays) {
    if (stay.date !== last?.date) [last, numberOf] = [null, placeNumbers()]
    const place = placeAt(stay, places)
    last = { ...stay, name: place?.name ?? null, place: place ? null : numberOf(stay), before: last }
    if (place) visits.get(place.id)!.push(last)
  }
  for (const list of visits.values()) list.reverse()
  return visits
}
