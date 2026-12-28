/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { zoneOf } from "../../../history/points.ts"
import type { Entry, Stay } from "../../../history/timeline.ts"
import type { VisitedPlaces } from "../../../history/visitedPlaces.ts"

/** A clock time as the day view shows it, in the zone the phone was in. */
export const clock = (at: number, zone: string) =>
  new Date(at * 1000).toLocaleTimeString(undefined, { timeStyle: "short", timeZone: zone })

/** Whether the viewer's clock times end in AM or PM. */
export const HOUR12 = new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).resolvedOptions().hour12 ?? false

/** Rounded down, as in the app, so both show the same for a trip. */
export function duration(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  // A year's time on trips; its minutes would only push the number out of its tile.
  if (minutes >= 100 * 60) return `${Math.floor(minutes / 60)} h`
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

export const distance = (meters: number) =>
  meters < 1000
    ? `${Math.round(meters)} m`
    : `${(meters / 1000).toLocaleString(undefined, { maximumFractionDigits: meters < 100_000 ? 1 : 0 })} km`

/** When an entry starts, as a clock time in the zone of its first point. */
export const startOf = (entry: Entry) =>
  entry.kind === "stay"
    ? clock(entry.start, entry.startZone)
    : clock(entry.trip.startTime, zoneOf(entry.trip.locations[0].point))

export const endOf = (entry: Entry) =>
  entry.kind === "stay"
    ? clock(entry.end, entry.endZone)
    : clock(entry.trip.endTime, zoneOf(entry.trip.locations.at(-1)!.point))

export const timesOf = (entry: Entry) => `${startOf(entry)}–${endOf(entry)}`

/** A stay's name, or its number where no named place reaches it. */
export const stayTitle = ({ place, name }: Pick<Stay, "place" | "name">) => name ?? `Place ${place}`

const MAP_NAME_CHARS = 24

/** Map text wraps but never ends in an ellipsis, so a long name is cut here. */
export function mapName(name: string): string {
  const chars = Array.from(new Intl.Segmenter().segment(name), ({ segment }) => segment)
  return chars.length > MAP_NAME_CHARS ? chars.slice(0, MAP_NAME_CHARS - 1).join("") + "…" : name
}

/** A line of parts that wraps only after a dot, so no time or duration is split. */
export const line = (...parts: string[]) => parts.map((part) => part.replaceAll(" ", "\u00a0")).join("\u00a0· ")

export function describe(entry: Entry) {
  if (entry.kind === "stay") {
    return {
      time: startOf(entry),
      title: stayTitle(entry),
      sub: [`until ${endOf(entry)}`, duration(entry.end - entry.start)]
    }
  }
  const { trip } = entry
  return {
    time: startOf(entry),
    title: `Trip ${trip.index}`,
    sub: [distance(trip.distance), duration(trip.endTime - trip.startTime)]
  }
}

export const tripsText = (trips: number) => (trips === 1 ? "1 trip" : `${trips} trips`)

/** A day in a line: "34 km · 5 trips · 2 h 10 min on trips". */
export const daySub = (meters: number, trips: number, moving: number) =>
  `${distance(meters)} · ${tripsText(trips)} · ${duration(moving)} on trips`

/** "2 unnamed places", nothing for none. */
export const unnamedText = (count: number) =>
  count === 0 ? "" : count === 1 ? "1 unnamed place" : `${count} unnamed places`

/** "Café Isar 3 h 1 min, Home 52 min, +2 unnamed": where a day was spent and how long. */
export const placesText = ({ named, unnamed }: VisitedPlaces) =>
  named.length
    ? [
        ...named.map(({ name, seconds }) => `${name}\u00a0${duration(seconds).replaceAll(" ", "\u00a0")}`),
        ...(unnamed ? [`+${unnamed}\u00a0unnamed`] : [])
      ].join(", ")
    : unnamedText(unnamed)
