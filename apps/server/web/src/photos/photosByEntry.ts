/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import { placeAt } from "../../../../../packages/shared/src/stays.ts"
import { haversine } from "../../../../../packages/shared/src/trips.ts"
import type { Photo } from "../api/immich.ts"
import { zoneOf } from "../history/points.ts"
import { type LatLon, offLine } from "../history/thin.ts"
import type { Entry, TripEntry } from "../history/timeline.ts"
import type { PhotoChoices } from "./photoChoices.ts"

/** How far outside a named place's circle a photo may be, to allow for the photo's own GPS error. */
const PLACE_MARGIN_METERS = 100
const UNNAMED_PLACE_METERS = 200
const ROUTE_METERS = 500

export const isLocated = (photo: Photo): photo is Photo & LatLon => photo.latitude !== undefined

const dayOf = (at: number) => Math.floor(at / 86_400)

/** How far the local clock of `zone` is ahead of UTC, in seconds. The Swedish format is close to ISO 8601. */
const offsetAt = (at: number, zone: string) =>
  Date.parse(`${new Date(at * 1000).toLocaleString("sv-SE", { timeZone: zone }).replace(" ", "T")}Z`) / 1000 - at

/**
 * When an entry began and ended on the local clock, which a photo's `takenAt` has. One that crosses time zones or a
 * clock change spans both clocks, since nothing tells which of them a photo in between goes by.
 */
function readSpan(entry: Entry) {
  const { start, end, zones } =
    entry.kind === "stay"
      ? { start: entry.start, end: entry.end, zones: [entry.startZone, entry.endZone] }
      : {
          start: entry.trip.startTime,
          end: entry.trip.endTime,
          zones: [entry.trip.locations[0], entry.trip.locations.at(-1)!].map(({ point }) => zoneOf(point))
        }
  const offsets = zones.flatMap((zone) => [offsetAt(start, zone), offsetAt(end, zone)])
  const [least, most] = [Math.min(...offsets), Math.max(...offsets)]
  return { entry, from: start + least, to: end + most, twoClocks: least !== most }
}

// Reading the offsets is slow, and a place's page matches the same visits again after every month and hidden photo.
const spans = new WeakMap<Entry, ReturnType<typeof readSpan>>()

function spanOf(entry: Entry) {
  const span = spans.get(entry) ?? readSpan(entry)
  spans.set(entry, span)
  return span
}

function isOnRoute(photo: LatLon, { trip: { locations } }: TripEntry): boolean {
  // The first location has none before it and is compared with itself.
  return locations.some((to, i) => offLine(photo, locations[Math.max(0, i - 1)], to) <= ROUTE_METERS)
}

function isNear(photo: LatLon, entry: Entry, named: readonly NamedPlace[]): boolean {
  if (entry.kind === "trip") return isOnRoute(photo, entry)
  const place = placeAt(entry, named)
  const { latitude, longitude } = place ?? entry
  const reach = place ? place.radius + PLACE_MARGIN_METERS : UNNAMED_PLACE_METERS
  return haversine(latitude, longitude, photo.latitude, photo.longitude) <= reach
}

/**
 * The photos taken during each stay and trip of a day. A photo with a location must also be
 * close to the place or the route. One without counts only if it names a camera: screenshots and pictures from a
 * messenger name none. Photos the user hid are left out, and so are all of a stay at a place without photos.
 */
export function photosByEntry(
  entries: readonly Entry[],
  named: readonly NamedPlace[],
  photos: readonly Photo[],
  { hidden, placesOff }: PhotoChoices
): Map<Entry, Photo[]> {
  // Entries with two clocks come last, so they take no photo that fits another one.
  const sorted = entries.map(spanOf).toSorted((a, b) => Number(a.twoClocks) - Number(b.twoClocks))
  // By local day, since a place can have years of visits and photos.
  const byDay = new Map<number, typeof sorted>()
  for (const span of sorted) {
    for (let day = dayOf(span.from); day <= dayOf(span.to); day++) byDay.set(day, [...(byDay.get(day) ?? []), span])
  }
  const found = new Map<Entry, Photo[]>()
  for (const photo of photos) {
    if (hidden.has(photo.id)) continue
    // A stay ends in the second the next trip starts, so the first entry that fits takes the photo.
    const span = byDay
      .get(dayOf(photo.takenAt))
      ?.find(
        ({ entry, from, to }) =>
          from <= photo.takenAt &&
          photo.takenAt <= to &&
          (isLocated(photo) ? isNear(photo, entry, named) : photo.camera)
      )
    if (span) found.set(span.entry, [...(found.get(span.entry) ?? []), photo])
  }
  for (const entry of found.keys()) {
    const place = entry.kind === "stay" ? placeAt(entry, named) : null
    if (place && placesOff.has(place.id)) found.delete(entry)
  }
  return found
}
