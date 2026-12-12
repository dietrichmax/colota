/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { zoneOf } from "./points.ts"
import { addDays, type DateRange } from "./range.ts"
import type { RangeDay } from "./rangeDays.ts"
import type { TrackPoint } from "./timeline.ts"

/** A stay or a trip as a share of its local day, from 0 at midnight to 1 at the next. */
export type Segment =
  | { kind: "stay"; from: number; to: number; place: number; name: string | null }
  | { kind: "trip"; from: number; to: number }

export type DayBar = {
  date: string
  active: boolean
  segments: Segment[]
  /** The day's longest stay, which names the day beside its bar. */
  longest: { seconds: number; place: number; name: string | null } | null
}

const clocks = new Map<string, Intl.DateTimeFormat>()

/** The local time of day in the zone, as a share of the day. */
export function shareOfDay(at: number, zone: string): number {
  let clock = clocks.get(zone)
  if (!clock) {
    const options = { hourCycle: "h23", hour: "numeric", minute: "numeric", second: "numeric", timeZone: zone } as const
    clocks.set(zone, (clock = new Intl.DateTimeFormat("en-GB", options)))
  }
  const parts = clock.formatToParts(at * 1000)
  const part = (type: string) => Number(parts.find((p) => p.type === type)!.value)
  return (part("hour") * 3600 + part("minute") * 60 + part("second")) / 86_400
}

const shareAt = (point: TrackPoint) => shareOfDay(point.timestamp, zoneOf(point.point))

/** One bar per date of the range, oldest first, with the range's place numbers from `rangeDaysOf`. */
export function dayBarsOf(range: DateRange, days: RangeDay[]): DayBar[] {
  const byDate = new Map(days.map((day) => [day.date, day]))
  const bars: DayBar[] = []
  for (let date = range.from; date <= range.to; date = addDays(date, 1)) {
    const day = byDate.get(date)
    const segments: Segment[] = []
    let longest: DayBar["longest"] = null
    for (const entry of day?.timeline.entries ?? []) {
      if (entry.kind === "stay") {
        const { place, name } = entry
        const from = shareOfDay(entry.start, entry.startZone)
        segments.push({ kind: "stay", from, to: Math.max(from, shareOfDay(entry.end, entry.endZone)), place, name })
        const seconds = entry.end - entry.start
        if (!longest || seconds > longest.seconds) longest = { seconds, place, name }
      } else {
        const from = shareAt(entry.trip.locations[0])
        segments.push({ kind: "trip", from, to: Math.max(from, shareAt(entry.trip.locations.at(-1)!)) })
      }
    }
    bars.push({ date, active: day !== undefined, segments, longest })
  }
  return bars
}
