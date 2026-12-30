/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import type { Photo } from "../api/immich.ts"
import type { Visit } from "../places/visits.ts"
import type { PhotoChoices } from "./photoChoices.ts"
import { photosByEntry } from "./photosByEntry.ts"

/** The month Immich is asked for, such as `2026-12`. */
export const monthOf = (date: string) => date.slice(0, 7)

/**
 * The photos of each visit, both newest first, from the months read so far. A visit without photos is left out. Months
 * overlap by the days next to them, so all are matched together, or a photo could show at two visits.
 */
export function photosByVisit(
  visits: readonly Visit[],
  named: readonly NamedPlace[],
  months: ReadonlyMap<string, readonly Photo[]>,
  choices: PhotoChoices
): { visit: Visit; photos: Photo[] }[] {
  const read = visits.filter(({ date }) => months.has(monthOf(date)))
  const photos = new Map([...months.values()].flat().map((photo) => [photo.id, photo]))
  const newestFirst = [...photos.values()].toSorted((a, b) => b.takenAt - a.takenAt)
  const found = photosByEntry(read, named, newestFirst, choices)
  return read.flatMap((visit) => {
    const photos = found.get(visit)
    return photos ? [{ visit, photos }] : []
  })
}

/** The newest of `months` not read yet, undefined once `goal` months were read or `goal` photos `found`. */
export function nextMonth(
  months: readonly string[],
  read: ReadonlyMap<string, unknown>,
  found: number,
  goal: { months: number; photos: number }
): string | undefined {
  const unread = months.filter((month) => !read.has(month))
  return months.length - unread.length < goal.months && found < goal.photos ? unread[0] : undefined
}
