/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type DateRange, formatDate, noon, spanOf } from "../history/range.ts"

/** The viewer's date at a time, as `2026-12-31`. */
export const viewerDate = (at: Date) => at.toLocaleDateString("en-CA")

export const today = () => viewerDate(new Date())

export const shortDate = (date: string) =>
  noon(date).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC"
  })

/** "Fri, 11 Dec", with the year only when it isn't this one. */
export const weekdayDate = (date: string, today: string) =>
  formatDate(date, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric"
  })

/** "10 December", with the year only when it isn't this one. */
export const monthDate = (date: string, today: string) =>
  formatDate(date, {
    day: "numeric",
    month: "long",
    year: date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric"
  })

export const longDate = (date: string) =>
  noon(date).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })

/** A day by its long name, a range by its span. */
export const rangeText = (range: DateRange, today: string) =>
  range.from === range.to ? longDate(range.from) : spanOf(range, today)

export const dayOf = (at: string) =>
  new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })

/** The time alone on the viewer's today, else after `day` of it. */
export function timeOnDay(at: Date, now: number, day: (at: Date) => string): string {
  const time = at.toLocaleTimeString(undefined, { timeStyle: "short" })
  return at.toDateString() === new Date(now).toDateString() ? time : `${day(at)} ${time}`
}

/** "5 min ago" within a day, then the date. A clock behind the server's reads as just now. */
export function ago(at: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`
  return `on ${dayOf(at)}`
}
