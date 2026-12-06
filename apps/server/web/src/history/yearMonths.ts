/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { DateRange } from "./range.ts"
import type { RangeDay } from "./rangeDays.ts"

/** A month of a year: its first date and the totals of its days with points. */
export type MonthRow = { month: string; distance: number; moving: number; trips: number; days: number }

/** The twelve months of a year range, each adding up its days as the range's totals do. */
export function monthsOf(range: DateRange, days: RangeDay[]): MonthRow[] {
  const year = range.from.slice(0, 4)
  const months = Array.from({ length: 12 }, (_, i) => ({
    month: `${year}-${String(i + 1).padStart(2, "0")}-01`,
    distance: 0,
    moving: 0,
    trips: 0,
    days: 0
  }))
  for (const day of days) {
    const row = months.find((month) => month.month.slice(0, 7) === day.date.slice(0, 7))
    if (!row) continue
    row.distance += day.timeline.distance
    row.moving += day.timeline.moving
    row.trips += day.trips
    row.days++
  }
  return months
}
