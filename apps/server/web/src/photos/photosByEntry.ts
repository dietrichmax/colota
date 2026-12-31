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
/** How long before or after a visit a photo still counts as taken around it. */
const AROUND_SECONDS = 3600

/** A photo at a stay or trip, with the place the user added it to if it shows there for that reason. */
export type ShownPhoto = Photo & { addedTo?: NamedPlace }

export const isLocated = (photo: Photo): photo is Photo & LatLon => photo.latitude !== undefined

const dayOf = (at: number) => Math.floor(at / 86_400)

/** How far the local clock of `zone` is ahead of UTC, in seconds. The Swedish format is close to ISO 8601. */
export const offsetAt = (at: number, zone: string) =>
  Date.parse(`${new Date(at * 1000).toLocaleString("sv-SE", { timeZone: zone }).replace(" ", "T")}Z`) / 1000 - at

/**
 * When an entry began and ended on the local clock, which a photo's `takenAt` has. One that crosses time zones or a
 * clock change spans both clocks, since nothing tells which of them a photo in between goes by.
 */
function readSpan<E extends Entry>(entry: E) {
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

type Span<E extends Entry> = ReturnType<typeof readSpan<E>>

// Reading the offsets is slow, and a place's page matches the same visits again after every month and hidden photo.
const spans = new WeakMap<Entry, Span<Entry>>()

function spanOf<E extends Entry>(entry: E): Span<E> {
  const span = (spans.get(entry) as Span<E> | undefined) ?? readSpan(entry)
  spans.set(entry, span)
  return span
}

/**
 * When the entries began and ended, by each local day they touch, since a place can have years of visits and photos.
 * Entries with two clocks come last, so they take no photo that fits another one.
 */
export function spansByDay<E extends Entry>(entries: readonly E[]): Map<number, Span<E>[]> {
  const byDay = new Map<number, Span<E>[]>()
  for (const span of entries.map(spanOf).toSorted((a, b) => Number(a.twoClocks) - Number(b.twoClocks))) {
    for (let day = dayOf(span.from); day <= dayOf(span.to); day++) byDay.set(day, [...(byDay.get(day) ?? []), span])
  }
  return byDay
}

/** The entry a photo was taken during, or else the nearest one up to an hour before or after it, of those that `fit`. */
export function entryAround<E extends Entry>(
  byDay: ReadonlyMap<number, Span<E>[]>,
  { takenAt }: Photo,
  fit: (entry: E) => boolean = () => true
): E | undefined {
  let nearest: E | undefined
  let least = AROUND_SECONDS + 1
  for (const day of new Set([dayOf(takenAt - AROUND_SECONDS), dayOf(takenAt + AROUND_SECONDS)])) {
    for (const { entry, from, to } of byDay.get(day) ?? []) {
      const away = Math.max(from - takenAt, takenAt - to, 0)
      if (away < least && fit(entry)) [nearest, least] = [entry, away]
    }
  }
  return nearest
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
 * messenger name none. A photo added to a place shows at the visit there it was taken around, and nowhere else. Photos
 * the user hid are left out, and so are all of a stay at a place without photos.
 */
export function photosByEntry<E extends Entry>(
  entries: readonly E[],
  named: readonly NamedPlace[],
  photos: readonly Photo[],
  { hidden, placesOff, added }: PhotoChoices
): Map<E, ShownPhoto[]> {
  const placeOf = (entry: Entry) => (entry.kind === "stay" ? placeAt(entry, named) : null)
  const addedTo = new Map<string, string[]>()
  for (const { photo, place } of added) {
    if (!placesOff.has(place)) addedTo.set(photo, [...(addedTo.get(photo) ?? []), place])
  }
  const byDay = spansByDay(entries)
  const found = new Map<E, ShownPhoto[]>()
  const show = (entry: E, photo: ShownPhoto) => found.set(entry, [...(found.get(entry) ?? []), photo])
  for (const photo of photos) {
    if (hidden.has(photo.id)) continue
    const places = addedTo.get(photo.id)
    const visit = places && entryAround(byDay, photo, (entry) => places.includes(placeOf(entry)?.id ?? ""))
    if (visit) {
      show(visit, { ...photo, addedTo: placeOf(visit)! })
      continue
    }
    // A stay ends in the second the next trip starts, so the first entry that fits takes the photo.
    const span = byDay
      .get(dayOf(photo.takenAt))
      ?.find(
        ({ entry, from, to }) =>
          from <= photo.takenAt &&
          photo.takenAt <= to &&
          (isLocated(photo) ? isNear(photo, entry, named) : photo.camera)
      )
    if (span) show(span.entry, photo)
  }
  for (const entry of found.keys()) {
    const place = placeOf(entry)
    if (place && placesOff.has(place.id)) found.delete(entry)
  }
  return found
}
