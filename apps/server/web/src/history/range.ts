/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

type Preset = "today" | "last7" | "thisWeek" | "lastWeek" | "thisMonth" | "lastMonth"

/** Local dates as YYYY-MM-DD, both ends included; one day when they are equal. `preset` is the one it was picked as. */
export type DateRange = { from: string; to: string; preset?: Preset }

/** The longest custom range, which the browser loads point by point; a year reads summaries. */
export const MAX_DAYS = 31

/** The server keeps nothing before 2000, the same floor as the app's year list. */
export const EARLIEST_DATE = "2000-01-01"

/** A local date read at noon UTC, so no zone moves it to another day. */
export const noon = (date: string) => new Date(`${date}T12:00:00Z`)
const iso = (day: Date) => day.toISOString().slice(0, 10)

export const formatDate = (date: string, options: Intl.DateTimeFormatOptions) =>
  noon(date).toLocaleDateString(undefined, { ...options, timeZone: "UTC" })

/** Days since 1970 of the UTC day with this date, as the server counts them. */
export const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000
export const dateOf = (day: number) => iso(new Date(day * 86_400_000))

export function addDays(date: string, days: number): string {
  const day = noon(date)
  day.setUTCDate(day.getUTCDate() + days)
  return iso(day)
}

export const daysBetween = (from: string, to: string) =>
  Math.round((noon(to).getTime() - noon(from).getTime()) / 86_400_000)

const lengthOf = ({ from, to }: DateRange) => daysBetween(from, to) + 1

/** Monday, as in the app. */
export function startOfWeek(date: string): string {
  return addDays(date, -((noon(date).getUTCDay() + 6) % 7))
}

/** The ISO week, which counts from the one that holds the year's first Thursday. */
export function weekNumber(date: string): number {
  const thursday = addDays(startOfWeek(date), 3)
  return Math.floor(daysBetween(startOfYear(thursday), thursday) / 7) + 1
}

export const startOfMonth = (date: string) => `${date.slice(0, 7)}-01`

export function endOfMonth(date: string): string {
  const day = noon(startOfMonth(date))
  day.setUTCMonth(day.getUTCMonth() + 1, 0)
  return iso(day)
}

/** The first of the month `months` away. */
export function addMonths(date: string, months: number): string {
  const day = noon(startOfMonth(date))
  day.setUTCMonth(day.getUTCMonth() + months)
  return iso(day)
}

export function presetRange(preset: Preset, today: string): DateRange {
  switch (preset) {
    case "today":
      return { from: today, to: today }
    case "last7":
      return { from: addDays(today, -6), to: today }
    case "thisWeek":
      return { from: startOfWeek(today), to: addDays(startOfWeek(today), 6) }
    case "lastWeek":
      return { from: addDays(startOfWeek(today), -7), to: addDays(startOfWeek(today), -1) }
    case "thisMonth":
      return { from: startOfMonth(today), to: endOfMonth(today) }
    case "lastMonth": {
      const from = addMonths(today, -1)
      return { from, to: endOfMonth(from) }
    }
  }
}

export const PRESETS: { preset: Preset; label: string }[] = [
  { preset: "today", label: "Today" },
  { preset: "last7", label: "Last 7 days" },
  { preset: "thisWeek", label: "This week" },
  { preset: "lastWeek", label: "Last week" },
  { preset: "thisMonth", label: "This month" },
  { preset: "lastMonth", label: "Last month" }
]

/**
 * The preset that gives exactly this range today: the one it was picked as while that still holds, else the first
 * that fits, where a week wins over the last 7 days on a Sunday.
 */
export function presetOf(range: DateRange, today: string): Preset | null {
  if (range.preset && sameRange(presetRange(range.preset, today), range)) return range.preset
  const order: Preset[] = ["today", "thisWeek", "lastWeek", "thisMonth", "lastMonth", "last7"]
  return order.find((preset) => sameRange(presetRange(preset, today), range)) ?? null
}

const sameRange = (a: DateRange, b: DateRange) => a.from === b.from && a.to === b.to

type Unit = Span | "days"

/** What the Day, Week, Month and Year switch shows. */
export type Span = "day" | "week" | "month" | "year"

const startOfYear = (date: string) => `${date.slice(0, 4)}-01-01`
const endOfYear = (date: string) => `${date.slice(0, 4)}-12-31`

export function unitOf({ from, to }: DateRange): Unit {
  if (from === to) return "day"
  if (from === startOfWeek(from) && to === addDays(from, 6)) return "week"
  if (from === startOfMonth(from) && to === endOfMonth(from)) return "month"
  if (from === startOfYear(from) && to === endOfYear(from)) return "year"
  return "days"
}

/** The range before (-1) or after (1) this one: a day, a week, a month, a year, or as many days as it holds. */
export function stepRange(range: DateRange, direction: -1 | 1): DateRange {
  switch (unitOf(range)) {
    case "day":
      return { from: addDays(range.from, direction), to: addDays(range.to, direction) }
    case "week":
      return { from: addDays(range.from, 7 * direction), to: addDays(range.to, 7 * direction) }
    case "month": {
      const from = addMonths(range.from, direction)
      return { from, to: endOfMonth(from) }
    }
    case "year": {
      const from = `${Number(range.from.slice(0, 4)) + direction}-01-01`
      return { from, to: endOfYear(from) }
    }
    case "days": {
      const length = lengthOf(range)
      return { from: addDays(range.from, length * direction), to: addDays(range.to, length * direction) }
    }
  }
}

/** The day, week, month or year that holds `date`. */
export function spanRange(span: Span, date: string): DateRange {
  switch (span) {
    case "day":
      return { from: date, to: date }
    case "week":
      return { from: startOfWeek(date), to: addDays(startOfWeek(date), 6) }
    case "month":
      return { from: startOfMonth(date), to: endOfMonth(date) }
    case "year":
      return { from: startOfYear(date), to: endOfYear(date) }
  }
}

/** The range of this one's kind that holds `date`: its week, month or year, else the day alone. */
export function rangeAround(range: DateRange, date: string): DateRange {
  const unit = unitOf(range)
  return spanRange(unit === "days" ? "day" : unit, date)
}

/** The date a switch to another span keeps: the picked day, else today while the range holds it, else its last day. */
export const anchorOf = (range: DateRange, today: string, picked: string | null) =>
  picked ?? (range.from <= today && today <= range.to ? today : range.to)

/** "Previous week", "Next 10 days": what the arrows beside the picker do. */
export function stepLabel(range: DateRange, direction: -1 | 1): string {
  return `${direction < 0 ? "Previous" : "Next"} ${kindOf(range)}`
}

/** "day", "week", "month", "year" or "10 days". */
export function kindOf(range: DateRange): string {
  const unit = unitOf(range)
  return unit === "days" ? `${lengthOf(range)} days` : unit
}

/** The days of a range up to today, the ones that can hold points. */
export const daysSoFar = (range: DateRange, today: string) =>
  range.from > today ? 0 : lengthOf({ from: range.from, to: range.to < today ? range.to : today })

const yearOf = (date: string) => date.slice(0, 4)

/** "30 Nov - 6 Dec", with the year when the range leaves this one; "November 2025" for a whole month, "2025" for a year. */
export function spanOf(range: DateRange, today: string): string {
  if (unitOf(range) === "year") return yearOf(range.from)
  const otherYear = yearOf(range.from) !== yearOf(today) || yearOf(range.to) !== yearOf(today)
  if (unitOf(range) === "month") return formatDate(range.from, { month: "long", ...(otherYear && { year: "numeric" }) })
  const day = (date: string) =>
    formatDate(date, { day: "numeric", month: "short", ...(otherYear && { year: "numeric" }) })
  return range.from === range.to ? day(range.from) : `${day(range.from)} - ${day(range.to)}`
}

/** "This week" for a range a preset gives today, else null. */
export function presetLabel(range: DateRange, today: string): string | null {
  const preset = presetOf(range, today)
  return preset && PRESETS.find((entry) => entry.preset === preset)!.label
}

/** "7 – 13 Dec 2026", "December 2026" for a whole month or "2026" for a year, as the picker shows a range. */
export function datesOf({ from, to }: DateRange): string {
  const unit = unitOf({ from, to })
  if (unit === "year") return yearOf(from)
  if (unit === "month") return formatDate(from, { month: "long", year: "numeric" })
  const days = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC"
  })
  return days.formatRange(noon(from), noon(to))
}

/** What the picker is called: "This week · 7 – 13 Dec 2026", or the dates alone for a range no preset names. */
export function rangeName(range: DateRange, today: string): string {
  const label = presetLabel(range, today)
  return label ? `${label} · ${datesOf(range)}` : datesOf(range)
}
