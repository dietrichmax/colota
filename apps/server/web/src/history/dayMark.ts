/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/**
 * How the calendar marks a day, null while `pointDays` is unknown. These are UTC days, so a day still to come can hold
 * points and today can lack the ones it has: the first gets no mark and today is never called empty.
 */
export function dayMark(date: string, today: string, pointDays: Set<string> | null): "recorded" | "empty" | null {
  if (!pointDays || date > today) return null
  if (pointDays.has(date)) return "recorded"
  return date < today ? "empty" : null
}
