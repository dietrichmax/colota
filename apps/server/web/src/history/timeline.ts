/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { countOf, type Point, zoneOf } from "./points.ts"
import {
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
}
export type TripEntry = { kind: "trip"; trip: Trip<TrackPoint> }
export type Entry = Stay | TripEntry

export type Timeline = { entries: Entry[]; distance: number; moving: number; points: number }

export const trackPoint = (point: Point): TrackPoint => ({
  latitude: point.lat / 1e7,
  longitude: point.lon / 1e7,
  timestamp: point.at,
  point
})

export const SAME_PLACE_METERS = 100

// A trip's ends belong to the trip, so a stay between two far-apart trips stays where the first one ended.
function stayOf(from: TrackPoint, to: TrackPoint, between: TrackPoint[]): Omit<Stay, "place"> {
  const at = between.length ? between : [from]
  const mean = (pick: (point: TrackPoint) => number) => at.reduce((sum, point) => sum + pick(point), 0) / at.length
  return {
    kind: "stay",
    start: from.timestamp,
    end: to.timestamp,
    startZone: zoneOf(from.point),
    endZone: zoneOf(to.point),
    latitude: mean((point) => point.latitude),
    longitude: mean((point) => point.longitude)
  }
}

/**
 * A day's trips by the app's trip rule with the trip edits the points carry, and the stays around them: from the first
 * point to the first trip, between two trips and from the last trip to the last point. Points must be sorted by time.
 */
export function timelineOf(points: Point[]): Timeline {
  const track = points.map(trackPoint)
  const edits = buildBoundaryOverrideMap(
    points.flatMap(({ at, edit }) =>
      edit ? [{ before_timestamp: edit.before, after_timestamp: at, action: edit.action }] : []
    )
  )
  const trips = segmentTrips(track, DEFAULT_GAP_SECONDS, edits).map((trip) => ({
    ...trip,
    distance: pathOf(trip.locations)
  }))
  const entries: Entry[] = []
  const places: Omit<Stay, "place">[] = []
  const addStay = (stay: Omit<Stay, "place">) => {
    let place = places.findIndex(
      (at) => haversine(at.latitude, at.longitude, stay.latitude, stay.longitude) <= SAME_PLACE_METERS
    )
    if (place < 0) place = places.push(stay) - 1
    entries.push({ ...stay, place: place + 1 })
  }
  let next = 0
  let from: TrackPoint | undefined = track[0]
  for (const trip of trips) {
    const first = trip.locations[0]
    if (from !== first) addStay(stayOf(from!, first, track.slice(next, trip.startIndex)))
    entries.push({ kind: "trip", trip })
    next = trip.startIndex + trip.locations.length
    from = trip.locations.at(-1)
  }
  const last = track.at(-1)
  if (from && last && (from !== last || !trips.length)) addStay(stayOf(from, last, track.slice(next)))
  return {
    entries,
    distance: trips.reduce((sum, trip) => sum + trip.distance, 0),
    moving: trips.reduce((sum, trip) => sum + trip.endTime - trip.startTime, 0),
    points: countOf(points)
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
