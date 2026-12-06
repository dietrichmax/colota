/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { daysBetween, type DateRange, EARLIEST_DATE, MAX_DAYS } from "./range.ts"

/** A custom range being chosen: the two date fields ("" while empty) and the day under the pointer. */
export type CustomRange = { first: string; last: string; hovered: string | null }

const sorted = (a: string, b: string): DateRange => (a <= b ? { from: a, to: b } : { from: b, to: a })

/** A day picked in the calendar: the first day, then the last, then a new first day. */
export function pickDay({ first, last }: CustomRange, date: string): CustomRange {
  if (!first || last) return { first: date, last: "", hovered: date }
  const { from, to } = sorted(first, date)
  return { first: from, last: to, hovered: null }
}

/** Whether the calendar refuses a day: one ahead of today, or one `MAX_DAYS` or more from the first while the last is open. */
export const outOfReach = ({ first, last }: CustomRange, date: string, today: string) =>
  date > today || (first !== "" && last === "" && Math.abs(daysBetween(first, date)) >= MAX_DAYS)

/** What the calendar draws: both ends once known, else the first day to the one under the pointer. */
export function markedOf(custom: CustomRange, today: string): DateRange | null {
  const { first, last, hovered } = custom
  if (!first) return null
  if (last) return sorted(first, last)
  return sorted(first, hovered && !outOfReach(custom, hovered, today) ? hovered : first)
}

/** Why the typed dates can't be applied yet, or null when they can or are still incomplete. */
export function rangeError({ first, last }: CustomRange, today: string): string | null {
  if ((first && first < EARLIEST_DATE) || (last && last < EARLIEST_DATE)) return "Dates start in 2000."
  if ((first && first > today) || (last && last > today)) return "A date can't be in the future."
  if (!first || !last) return null
  if (last < first) return "The end date is before the start date."
  if (daysBetween(first, last) >= MAX_DAYS) return `A range spans at most ${MAX_DAYS} days.`
  return null
}

/** The range to apply, once both dates are there and fine. */
export const appliable = (custom: CustomRange, today: string): DateRange | null =>
  custom.first && custom.last && !rangeError(custom, today) ? { from: custom.first, to: custom.last } : null
