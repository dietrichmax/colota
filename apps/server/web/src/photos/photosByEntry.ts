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

/** How far outside a named place's circle a photo may be, to allow for the photo's own GPS error. */
const PLACE_MARGIN_METERS = 100
const UNNAMED_PLACE_METERS = 200
const ROUTE_METERS = 500

const isLocated = (photo: Photo): photo is Photo & LatLon => photo.latitude !== undefined

/** How far the local clock of `zone` is ahead of UTC, in seconds. The Swedish format is close to ISO 8601. */
const offsetAt = (at: number, zone: string) =>
  Date.parse(`${new Date(at * 1000).toLocaleString("sv-SE", { timeZone: zone }).replace(" ", "T")}Z`) / 1000 - at

/**
 * When an entry began and ended on the local clock, which a photo's `takenAt` has. One that crosses time zones or a
 * clock change spans both clocks, since nothing tells which of them a photo in between goes by.
 */
function spanOf(entry: Entry) {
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
 * messenger name none.
 */
export function photosByEntry(
  entries: readonly Entry[],
  named: readonly NamedPlace[],
  photos: readonly Photo[]
): Map<Entry, Photo[]> {
  // Entries with two clocks come last, so they take no photo that fits another one.
  const spans = entries.map(spanOf).toSorted((a, b) => Number(a.twoClocks) - Number(b.twoClocks))
  const found = new Map<Entry, Photo[]>()
  for (const photo of photos) {
    // A stay ends in the second the next trip starts, so the first entry that fits takes the photo.
    const span = spans.find(
      ({ entry, from, to }) =>
        from <= photo.takenAt && photo.takenAt <= to && (isLocated(photo) ? isNear(photo, entry, named) : photo.camera)
    )
    if (span) found.set(span.entry, [...(found.get(span.entry) ?? []), photo])
  }
  return found
}
