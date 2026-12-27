/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/** The stays between a day's trips and the named place each is at, which the browser shares with the app. */

import { haversine, type Trip, type TripPoint } from "./trips.ts"

const SAME_PLACE_METERS = 100

/**
 * The time between trips, from the point it starts at to the one it ends at. It sits at the mean of the points between
 * the trips, else where the trip before it ended, since a trip's ends belong to the trip. A deleted trip leaves the
 * points of two places in one stay, so only those within `SAME_PLACE_METERS` of its first place count. Its first place
 * is the first point whose next point is within that distance, so a stray fix doesn't count.
 */
export interface StaySpan<T extends TripPoint = TripPoint> {
  from: T
  to: T
  latitude: number
  longitude: number
}

export type DayEntry<T extends TripPoint = TripPoint> =
  { kind: "stay"; stay: StaySpan<T> } | { kind: "trip"; trip: Trip<T> }

const isNear = (a: TripPoint, b: TripPoint) =>
  haversine(a.latitude, a.longitude, b.latitude, b.longitude) <= SAME_PLACE_METERS

function stayOf<T extends TripPoint>(from: T, to: T, between: T[]): StaySpan<T> {
  const points = between.length ? between : [from]
  const anchor = points.find((point, i) => i + 1 < points.length && isNear(point, points[i + 1])) ?? points[0]
  const at = points.filter((point) => isNear(anchor, point))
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

/**
 * Numbers the places of stays handed to it oldest first, from 1 in the order of the first stay at each: a stay within
 * `SAME_PLACE_METERS` of a numbered place's first stay takes its number.
 */
export function placeNumbers(): (stay: { latitude: number; longitude: number }) => number {
  const firsts: { latitude: number; longitude: number }[] = []
  return (stay) => {
    const known = firsts.findIndex((at) => isNear(at, stay))
    return known < 0 ? firsts.push(stay) : known + 1
  }
}
