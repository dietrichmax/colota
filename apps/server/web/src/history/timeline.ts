/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { countOf, type Point, zoneOf } from "./points.ts"
import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import { dayEntriesOf, placeAt, placeNumbers } from "../../../../../packages/shared/src/stays.ts"
import { type TripEdit, withListEdits } from "../../../../../packages/shared/src/tripEdits.ts"
import {
  type BoundaryAction,
  buildBoundaryOverrideMap,
  DEFAULT_GAP_SECONDS,
  haversine,
  segmentTrips,
  type Trip,
  type TripPoint
} from "../../../../../packages/shared/src/trips.ts"

export type TrackPoint = TripPoint & { timestamp: number; point: Point }

export type Stay = {
  kind: "stay"
  start: number
  end: number
  startZone: string
  endZone: string
  latitude: number
  longitude: number
  /** Numbers the day's places from 1 in order of the first visit; stays at the same place share it. */
  place: number
  /** The named place it is at, which titles it instead of its number. */
  name: string | null
}
export type TripEntry = { kind: "trip"; trip: Trip<TrackPoint> }
export type Entry = Stay | TripEntry

/**
 * `track` is every point the trips were cut from, which their `startIndex` counts in, and `edits` the edits they were cut
 * by, so a split or merge starts from both.
 */
export type Timeline = {
  entries: Entry[]
  distance: number
  moving: number
  points: number
  track: TrackPoint[]
  edits: Map<string, BoundaryAction>
}

export const trackPoint = (point: Point): TrackPoint => ({
  latitude: point.lat / 1e7,
  longitude: point.lon / 1e7,
  timestamp: point.at,
  point
})

/** The trip edits the points carry with the account's edit list over them (FORMATS.md, Trip Edits). */
function boundaryEditsOf(points: Point[], listEdits: readonly TripEdit[] = []) {
  const carried = buildBoundaryOverrideMap(
    points.flatMap(({ at, edit }) =>
      edit ? [{ before_timestamp: edit.before, after_timestamp: at, action: edit.action }] : []
    )
  )
  return withListEdits(carried, listEdits)
}

/**
 * A day's trips by the app's trip rule with the trip edits the points carry and those of the account's list, and the
 * stays around them by the shared rule, each named by the place it is at. Points must be sorted by time.
 */
export function timelineOf(
  points: Point[],
  named: readonly NamedPlace[] = [],
  listEdits: readonly TripEdit[] = []
): Timeline {
  const track = points.map(trackPoint)
  const edits = boundaryEditsOf(points, listEdits)
  const trips = segmentTrips(track, DEFAULT_GAP_SECONDS, edits).map((trip) => ({
    ...trip,
    distance: pathOf(trip.locations)
  }))
  const entries: Entry[] = []
  const numberOf = placeNumbers()
  for (const entry of dayEntriesOf(track, trips)) {
    if (entry.kind === "trip") {
      entries.push(entry)
      continue
    }
    const { from, to, latitude, longitude } = entry.stay
    entries.push({
      kind: "stay",
      start: from.timestamp,
      end: to.timestamp,
      startZone: zoneOf(from.point),
      endZone: zoneOf(to.point),
      latitude,
      longitude,
      place: numberOf(entry.stay),
      name: placeAt(entry.stay, named)?.name ?? null
    })
  }
  return {
    entries,
    distance: trips.reduce((sum, trip) => sum + trip.distance, 0),
    moving: trips.reduce((sum, trip) => sum + trip.endTime - trip.startTime, 0),
    points: countOf(points),
    track,
    edits
  }
}

/** The trip rule's distance, where a summary's point brings the path it stands for. */
function pathOf(track: TrackPoint[]): number {
  let total = 0
  for (let i = 1; i < track.length; i++) {
    const [from, to] = [track[i - 1], track[i]]
    total += to.point.path ?? haversine(from.latitude, from.longitude, to.latitude, to.longitude)
  }
  return total
}

// A copy of TRIP_COLORS in apps/mobile/src/utils/trips.ts.
const TRIP_COLORS = ["#3B82F6", "#10B981", "#F59E0B", "#EF4444", "#8B5CF6", "#EC4899"]

export const colorAt = (index: number) => TRIP_COLORS[(index - 1) % TRIP_COLORS.length]
export const tripColor = (trip: Trip) => colorAt(trip.index)

/** The colour of every trip on a range's map, where the cycle of a day's colours would mean nothing. */
export const RANGE_COLOR = TRIP_COLORS[0]

/** When an entry starts, in Unix seconds; no two entries of a day share it. */
export const startTime = (entry: Entry) => (entry.kind === "stay" ? entry.start : entry.trip.startTime)

/** The entry that starts at `at`, or null, so a selection survives points added before it. */
export function indexAt(entries: Entry[], at: number | null): number | null {
  const index = entries.findIndex((entry) => startTime(entry) === at)
  return index < 0 ? null : index
}

/** The trip that starts at `start` with the stays right before and after it, or null once no trip starts there. */
export function tripAt(entries: Entry[], start: number) {
  const at = indexAt(entries, start) ?? -1
  const entry = entries[at]
  if (entry?.kind !== "trip") return null
  const stay = (next?: Entry) => (next?.kind === "stay" ? next : null)
  return { entry, from: stay(entries[at - 1]), to: stay(entries[at + 1]) }
}

/** The trip the point at `at` lies on, or null when it lies on none. */
export function tripWith(entries: Entry[], at: number): Trip<TrackPoint> | null {
  const entry = entries.find((entry) => entry.kind === "trip" && entry.trip.startTime <= at && entry.trip.endTime >= at)
  return entry?.kind === "trip" ? entry.trip : null
}
