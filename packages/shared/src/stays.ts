/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/** The stays between a day's trips and the named place each is at, which the browser shares with the app. */

import { haversine, type Trip, type TripPoint } from "./trips.ts"

/**
 * The time between trips, from the point it starts at to the one it ends at. It sits at the mean of the points between
 * the trips, else where the trip before it ended, since a trip's ends belong to the trip.
 */
export interface StaySpan<T extends TripPoint = TripPoint> {
  from: T
  to: T
  latitude: number
  longitude: number
}

export type DayEntry<T extends TripPoint = TripPoint> =
  { kind: "stay"; stay: StaySpan<T> } | { kind: "trip"; trip: Trip<T> }

function stayOf<T extends TripPoint>(from: T, to: T, between: T[]): StaySpan<T> {
  const at = between.length ? between : [from]
  const mean = (pick: (point: T) => number) => at.reduce((sum, point) => sum + pick(point), 0) / at.length
  return { from, to, latitude: mean((point) => point.latitude), longitude: mean((point) => point.longitude) }
}

/**
 * A day's trips with the stays around them: from the first point to the first trip, between two trips and from the
 * last trip to the last point. A day without a trip is one stay. `track` is sorted by time and `trips` came from it.
 * `fixtures/stays` pins this and `placeAt`.
 */
export function dayEntriesOf<T extends TripPoint>(track: T[], trips: Trip<T>[]): DayEntry<T>[] {
  const entries: DayEntry<T>[] = []
  let next = 0
  let from: T | undefined = track[0]
  for (const trip of trips) {
    const first = trip.locations[0]
    if (from !== first) entries.push({ kind: "stay", stay: stayOf(from!, first, track.slice(next, trip.startIndex)) })
    entries.push({ kind: "trip", trip })
    next = trip.startIndex + trip.locations.length
    from = trip.locations[trip.locations.length - 1]
  }
  const last = track[track.length - 1]
  if (from && last && (from !== last || !trips.length)) {
    entries.push({ kind: "stay", stay: stayOf(from, last, track.slice(next)) })
  }
  return entries
}

/** The named place a stay is at: the nearest one whose centre lies within its radius in metres, or null. */
export function placeAt<P extends { latitude: number; longitude: number; radius: number }>(
  stay: { latitude: number; longitude: number },
  places: readonly P[]
): P | null {
  let nearest: P | null = null
  let nearestMeters = Infinity
  for (const place of places) {
    const meters = haversine(place.latitude, place.longitude, stay.latitude, stay.longitude)
    if (meters <= place.radius && meters < nearestMeters) {
      nearest = place
      nearestMeters = meters
    }
  }
  return nearest
}
