/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import { haversine } from "../../../../../packages/shared/src/trips.ts"
import type { Photo } from "../api/immich.ts"
import type { Visit } from "../places/visits.ts"
import { entryAround, isLocated, spansByDay } from "./photosByEntry.ts"
import { byDate, dateTaken, monthOf, photosOf, visitsRead } from "./photosByVisit.ts"

/** How far outside a place's circle a photo may be to be suggested for it. */
const AROUND_METERS = 500

/**
 * The photos taken around each visit of a `place`, both newest first, from the months read so far. One without a
 * location needs a camera named. The ones to `leaveOut` are missing.
 */
export function photosAroundVisits(
  place: NamedPlace,
  visits: readonly Visit[],
  months: ReadonlyMap<string, readonly Photo[]>,
  leaveOut: (id: string) => boolean
): { visit: Visit; photos: Photo[] }[] {
  const read = visitsRead(visits, months)
  const byDay = spansByDay(read)
  const found = new Map<Visit, Photo[]>()
  for (const photo of photosOf(months)) {
    const near = isLocated(photo)
      ? haversine(place.latitude, place.longitude, photo.latitude, photo.longitude) <= place.radius + AROUND_METERS
      : photo.camera
    const visit = near && !leaveOut(photo.id) && entryAround(byDay, photo)
    if (visit) found.set(visit, [...(found.get(visit) ?? []), photo])
  }
  return read.flatMap((visit) => (found.has(visit) ? [{ visit, photos: found.get(visit)! }] : []))
}

/** The photos taken in a month such as `2026-12` by date, newest first. Immich also gives the days next to it. */
export const photosOfMonth = (photos: readonly Photo[], month: string) =>
  byDate(photos.filter((photo) => monthOf(dateTaken(photo)) === month).toSorted((a, b) => b.takenAt - a.takenAt))
