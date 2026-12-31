/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import type { Photo } from "../api/immich.ts"
import type { Visit } from "../places/visits.ts"
import { dateOf } from "../history/range.ts"
import { addedTo, type PhotoChoices } from "./photoChoices.ts"
import { photosByEntry, type ShownPhoto } from "./photosByEntry.ts"

/** The month Immich is asked for, such as `2026-12`. */
export const monthOf = (date: string) => date.slice(0, 7)

/** The local date a photo was taken on. */
export const dateTaken = ({ takenAt }: Pick<Photo, "takenAt">) => dateOf(Math.floor(takenAt / 86_400))

/** The photos of a visit, or of a date on which only photos the user added to the place were taken. */
export type PhotoGroup = { visit: Visit | null; date: string; photos: ShownPhoto[] }

/** Every photo of the `months` once, newest first. Months overlap by the days next to them. */
export function photosOf(months: ReadonlyMap<string, readonly Photo[]>): Photo[] {
  const photos = new Map([...months.values()].flat().map((photo) => [photo.id, photo]))
  return [...photos.values()].toSorted((a, b) => b.takenAt - a.takenAt)
}

/** `photos` by the date they were taken on, both in the order they come in. */
export function byDate<P extends Photo>(photos: readonly P[]): { date: string; photos: P[] }[] {
  const dates = new Map<string, P[]>()
  for (const photo of photos) {
    const date = dateTaken(photo)
    dates.set(date, [...(dates.get(date) ?? []), photo])
  }
  return [...dates].map(([date, photos]) => ({ date, photos }))
}

export const visitsRead = (visits: readonly Visit[], months: ReadonlyMap<string, unknown>) =>
  visits.filter(({ date }) => months.has(monthOf(date)))

/**
 * The photos of a `place` by visit, both newest first, from the months read so far. A visit without photos is left out.
 * Photos the user added that belong to no visit follow by date. All months are matched together, or a photo could show
 * at two visits.
 */
export function photosByVisit(
  place: NamedPlace,
  visits: readonly Visit[],
  named: readonly NamedPlace[],
  months: ReadonlyMap<string, readonly Photo[]>,
  choices: PhotoChoices
): PhotoGroup[] {
  const photos = photosOf(months)
  const found = photosByEntry(visitsRead(visits, months), named, photos, choices)
  const added = new Set(addedTo(choices, place.id).map(({ photo }) => photo))
  const shown = new Set([...found.values()].flat().map(({ id }) => id))
  const alone = photos.filter(({ id }) => added.has(id) && !shown.has(id) && !choices.hidden.has(id))
  return [
    ...[...found].map(([visit, photos]) => ({ visit, date: visit.date, photos })),
    ...byDate(alone.map((photo) => ({ ...photo, addedTo: place }))).map((group) => ({ visit: null, ...group }))
  ].toSorted((a, b) => b.photos[0].takenAt - a.photos[0].takenAt)
}

/**
 * The month to read next, the newest first: one of the newest `goal` months with a visit, or one an `added` photo was
 * taken in, however old it is. Undefined once these were read or `goal` photos were `found`.
 */
export function nextMonth(
  visited: readonly string[],
  added: ReadonlySet<string>,
  read: ReadonlyMap<string, unknown>,
  found: number,
  goal: { months: number; photos: number }
): string | undefined {
  if (found >= goal.photos) return undefined
  const wanted = new Set([...visited.slice(0, goal.months), ...added])
  return [...wanted].sort().findLast((month) => !read.has(month))
}
