/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type Decoded, UNKNOWN } from "../history/points.ts"
import { thinPoints } from "../history/thin.ts"
import type { ImportPoint } from "./dawarich.ts"

export type DayPoints = { day: number; points: ImportPoint[] }
type Encodable = { zones: string[]; notes: string[]; points: Decoded[]; edits: [] }

const MAX_INT = 2 ** 31 - 1

/** A 32-bit value in FORMATS.md's units, unknown for none or one that doesn't fit. */
function int(value: number | null, scale = 1): number {
  if (value === null) return UNKNOWN
  const rounded = Math.round(value * scale)
  return rounded > UNKNOWN && rounded <= MAX_INT ? rounded : UNKNOWN
}

/**
 * The points by UTC day in time order, keeping the first of each second as a phone keeps one point a second, and how
 * many it dropped for that.
 */
export function byDay(points: ImportPoint[]): { days: DayPoints[]; repeated: number } {
  const sorted = [...points].sort((a, b) => a.at - b.at)
  const days: DayPoints[] = []
  let repeated = 0
  for (const [i, point] of sorted.entries()) {
    if (i > 0 && sorted[i - 1].at === point.at) {
      repeated++
      continue
    }
    const day = Math.floor(point.at / 86_400)
    if (days.at(-1)?.day !== day) days.push({ day, points: [] })
    days.at(-1)!.points.push(point)
  }
  return { days, repeated }
}

/** The day's points without those at a second the server already holds a point at. */
export function withoutHeld({ day, points }: DayPoints, held: Set<number>): DayPoints {
  return { day, points: points.filter((point) => !held.has(point.at)) }
}

/** A day's points as a `day` block holds them, numbered from 1 in time order. */
export function dayColumns({ day, points }: DayPoints, zone: string): Encodable {
  const columns = points.map((point, i) => ({
    time: point.at - day * 86_400,
    lat: int(point.lat, 1e7),
    lon: int(point.lon, 1e7),
    accuracy: int(point.accuracy),
    altitude: int(point.altitude),
    speed: UNKNOWN,
    bearing: int(point.bearing, 10),
    battery: int(point.battery),
    batteryStatus: int(point.batteryStatus),
    zone: 0,
    note: 0,
    upload: i + 1
  }))
  return { zones: [zone], notes: [], points: columns, edits: [] }
}

/** The day's summary: the points `thinPoints` keeps, each with how many it stands for and the path to it. */
export function summaryColumns(day: DayPoints, zone: string): Encodable {
  const local = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: zone })
  const all = dayColumns(day, zone)
  const kept = thinPoints(
    day.points.map((point) => ({ latitude: point.lat, longitude: point.lon, timestamp: point.at })),
    (i) => local.format(day.points[i].at * 1000)
  )
  const points = kept.map(({ index, count, path }) => ({ ...all.points[index], count, path }))
  return { ...all, points }
}
