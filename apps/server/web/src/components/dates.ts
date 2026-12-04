/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

// A local date as YYYY-MM-DD, read at noon UTC so no zone moves it to another day.
const noon = (date: string) => new Date(`${date}T12:00:00Z`)

export const today = () => new Date().toLocaleDateString("en-CA")

export function shift(date: string, days: number): string {
  const day = noon(date)
  day.setUTCDate(day.getUTCDate() + days)
  return day.toISOString().slice(0, 10)
}

export const shortDate = (date: string) =>
  noon(date).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC"
  })

export const longDate = (date: string) =>
  noon(date).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })

export const dayOf = (at: string) =>
  new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })
