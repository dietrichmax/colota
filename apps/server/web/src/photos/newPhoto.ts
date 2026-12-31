/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import { type Limited, limitOf } from "../api/request.ts"
import type { Point } from "../history/points.ts"
import type { LatLon } from "../history/thin.ts"
import { readPhotoData } from "./photoData.ts"
import { dateTaken } from "./photosByVisit.ts"
import { whereTaken } from "./whereTaken.ts"

/**
 * Where the location Immich shows for a photo comes from: the photo's `own`, none, the user's `track` at that time or
 * the `centre` of the place. `unread` is for a track that couldn't be loaded, with the `limit`
 * if there was one.
 */
export type PhotoLocation =
  { from: "own" | "none" } | { from: "unread"; limit: Limited | null } | { from: "track" | "centre"; at: LatLon }

/** `takenAt` is the date of the file when the photo has none, as `fileDate` says. */
export type NewPhoto = { file: File; takenAt: number; fileDate: boolean; location: PhotoLocation }

/** When the file last changed, on the browser's clock. */
const changedAt = ({ lastModified }: File) =>
  Math.floor(lastModified / 1000) - new Date(lastModified).getTimezoneOffset() * 60

/**
 * What an upload needs to know about a file, null when it is no photo Colota uploads. `pointsAround` gives the user's
 * points of a date and of the days next to it.
 */
export async function readNewPhoto(
  file: File,
  place: NamedPlace,
  addsLocation: boolean,
  pointsAround: (date: string) => Promise<Point[]>
): Promise<NewPhoto | null> {
  const data = await readPhotoData(file)
  if (!data) return null
  const { takenAt, offset, located } = data
  const photo = { file, takenAt: takenAt ?? changedAt(file), fileDate: takenAt === null }
  if (located) return { ...photo, location: { from: "own" } }
  if (!addsLocation) return { ...photo, location: { from: "none" } }
  try {
    const at = takenAt !== null && whereTaken(await pointsAround(dateTaken({ takenAt })), { takenAt, offset })
    if (at) return { ...photo, location: { from: "track", at } }
  } catch (error) {
    return { ...photo, location: { from: "unread", limit: limitOf(error) } }
  }
  const { latitude, longitude } = place
  return { ...photo, location: { from: "centre", at: { latitude, longitude } } }
}
