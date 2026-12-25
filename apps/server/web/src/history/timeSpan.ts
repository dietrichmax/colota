/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type Point, zoneOf } from "./points.ts"
import type { Entry, Stay } from "./timeline.ts"
import { timesOf } from "./trash.ts"

/** Clock times (HH:MM) of one date, both minutes included. */
export type TimeSpan = {
  from: string
  to: string
  /** Set for a stay: its first and last second and how many of the trips beside it are in it. */
  visit?: { first: number; last: number; trips: number }
}

export const WHOLE_DAY: TimeSpan = { from: "00:00", to: "23:59" }

/**
 * The local clock time of a point in its own zone, as HH:MM, for many points at once. No zone's offset has seconds in
 * the years the app records, so all points of a minute share it.
 */
function clockReader(): (point: Pick<Point, "at" | "zoneName">) => string {
  const formats = new Map<string, Intl.DateTimeFormat>()
  const seen = new Map<string, string>()
  return (point) => {
    const key = `${point.zoneName}/${Math.floor(point.at / 60)}`
    let clock = seen.get(key)
    if (!clock) {
      let format = formats.get(point.zoneName)
      if (!format) {
        const options = { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: zoneOf(point) } as const
        formats.set(point.zoneName, (format = new Intl.DateTimeFormat("en-GB", options)))
      }
      seen.set(key, (clock = format.format(point.at * 1000)))
    }
    return clock
  }
}

/**
 * The points of a date from `from` to `to`, each read in its own zone, or null when there are none. While the times are
 * the visit's own they pick its seconds: clocks repeat or run back across a change of zone or summer time.
 */
export function pointsIn(points: Point[], { visit, ...span }: TimeSpan, from: string, to: string) {
  if (!from || !to) return null
  if (visit && from === span.from && to === span.to) {
    return timesOf("span", points, ({ at }) => at >= visit.first && at <= visit.last)
  }
  const clock = clockReader()
  return timesOf("span", points, (point) => clock(point) >= from && clock(point) <= to)
}

/** The time of a stay with the trips `before` and `after` it: a stay always shows between two trips, so it goes with them. */
export function visitSpan(stay: Stay, before?: Entry, after?: Entry): TimeSpan {
  const there = before?.kind === "trip" ? before.trip : null
  const back = after?.kind === "trip" ? after.trip : null
  const first = there ? there.locations[0].point : { at: stay.start, zoneName: stay.startZone }
  const last = back ? back.locations.at(-1)!.point : { at: stay.end, zoneName: stay.endZone }
  const clock = clockReader()
  const trips = Number(there !== null) + Number(back !== null)
  return { from: clock(first), to: clock(last), visit: { first: first.at, last: last.at, trips } }
}
