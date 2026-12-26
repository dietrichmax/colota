/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { addDays, type DateRange, formatDate, startOfMonth } from "../../../history/range.ts"
import type { RangeDays } from "../../../history/rangeDays.ts"
import { usualPlace, type VisitedPlaces, visitedPlaces } from "../../../history/visitedPlaces.ts"
import { monthsOf } from "../../../history/yearMonths.ts"
import { longDate } from "../../../utils/dates.ts"
import { daySub, placesText, tripsText, unnamedText } from "./entryText.ts"

/** `meters` is null where the day or month has no points; `more` counts the places `text` leaves out. */
export type RangeRow = {
  key: string
  name: string
  label: string
  meters: number | null
  text?: string
  more?: string
}

/** The first two names, and how many places come after them. */
function shortened({ named, unnamed }: VisitedPlaces): Pick<RangeRow, "text" | "more"> {
  if (!named.length) return { text: unnamedText(unnamed) }
  const more = named.length + unnamed - Math.min(named.length, 2)
  return {
    text: named
      .slice(0, 2)
      .map(({ name }) => name)
      .join(", "),
    more: more ? `+${more}` : undefined
  }
}

/** Every date of the range, oldest first. */
export function dayRows({ from, to }: DateRange, { days }: RangeDays, oneLine: boolean): RangeRow[] {
  const usual = usualPlace(days)
  const rows: RangeRow[] = []
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const name = formatDate(date, { weekday: "short", day: "numeric" })
    const day = days.find((day) => day.date === date)
    if (!day) {
      rows.push({ key: date, name, label: `${longDate(date)}, no points`, meters: null })
      continue
    }
    const places = visitedPlaces([day], usual)
    const { distance, moving } = day.timeline
    const all = placesText(places)
    rows.push({
      key: date,
      name,
      label: [longDate(date), daySub(distance, day.trips, moving), all].filter(Boolean).join(", "),
      meters: distance,
      // A day cut in the middle of a trip can hold no stay.
      ...(all ? (oneLine ? shortened(places) : { text: all }) : { text: tripsText(day.trips) })
    })
  }
  return rows
}

export function monthRows(range: DateRange, { days }: RangeDays): RangeRow[] {
  const usual = usualPlace(days)
  return monthsOf(range, days).map(({ month, distance, trips, moving, days: active }) => {
    const name = formatDate(month, { month: "long" })
    if (!active) return { key: month, name, label: `${name}, no points`, meters: null }
    const count = active === 1 ? "1 day" : `${active} days`
    const places = visitedPlaces(
      days.filter(({ date }) => startOfMonth(date) === month),
      usual
    )
    const { text, more } = shortened(places)
    return {
      key: month,
      name,
      label: [name, daySub(distance, trips, moving), count, text, more].filter(Boolean).join(", "),
      meters: distance,
      text: [count, text].filter(Boolean).join(" · "),
      more
    }
  })
}
