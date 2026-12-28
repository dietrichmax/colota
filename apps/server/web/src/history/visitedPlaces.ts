/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { RangeDay } from "./rangeDays.ts"
import type { Stay } from "./timeline.ts"

export type VisitedPlaces = {
  /** The longest stayed at first, the range's usual place last. */
  named: { name: string; seconds: number }[]
  unnamed: number
}

const staysOf = (days: RangeDay[]): Stay[] =>
  days.flatMap(({ timeline }) => timeline.entries.filter((entry) => entry.kind === "stay"))

/**
 * The named place on the most days, the longest stayed at where two tie: mostly home, which says least about a day.
 * Null where no place was visited on two days, as on a trip.
 */
export function usualPlace(days: RangeDay[]): string | null {
  const places = new Map<string, { days: number; seconds: number }>()
  for (const day of days) {
    for (const { name, seconds } of visitedPlaces([day], null).named) {
      const place = places.get(name) ?? { days: 0, seconds: 0 }
      places.set(name, { days: place.days + 1, seconds: place.seconds + seconds })
    }
  }
  const [first] = [...places].sort(([, a], [, b]) => b.days - a.days || b.seconds - a.seconds)
  return first && first[1].days > 1 ? first[0] : null
}

/** The places of some of a range's days, whose place numbers count across the range. */
export function visitedPlaces(days: RangeDay[], usual: string | null): VisitedPlaces {
  const named = new Map<string, number>()
  const unnamed = new Set<number | null>()
  for (const { name, place, start, end } of staysOf(days)) {
    if (name === null) unnamed.add(place)
    else named.set(name, (named.get(name) ?? 0) + end - start)
  }
  return {
    named: [...named]
      .map(([name, seconds]) => ({ name, seconds }))
      .sort((a, b) => Number(a.name === usual) - Number(b.name === usual) || b.seconds - a.seconds),
    unnamed: unnamed.size
  }
}
