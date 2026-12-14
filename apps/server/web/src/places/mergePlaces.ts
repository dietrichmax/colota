/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { haversine } from "../../../../../packages/shared/src/trips.ts"
import {
  apartFrom,
  keptApart,
  MAX_RADIUS,
  type NamedPlace,
  type PlaceList,
  withApart,
  withoutPlace,
  withPlace
} from "../../../../../packages/shared/src/places.ts"

const distance = (a: NamedPlace, b: NamedPlace) => haversine(a.latitude, a.longitude, b.latitude, b.longitude)

/** The nearest other place whose circle overlaps `place`'s and that the user didn't keep apart from it. */
export function samePlaceAs(place: NamedPlace, list: PlaceList): { other: NamedPlace; distance: number } | null {
  let nearest: { other: NamedPlace; distance: number } | null = null
  for (const other of list.places) {
    if (other.id === place.id || keptApart(list, place.id, other.id)) continue
    const metres = distance(place, other)
    if (metres < place.radius + other.radius && (!nearest || metres < nearest.distance))
      nearest = { other, distance: metres }
  }
  return nearest
}

/**
 * The radius at which `keep`'s circle covers `other`'s, at most `MAX_RADIUS`, so a stay `other` named takes `keep`'s
 * name unless a third place's centre lies nearer. Past the cap the far edge of `other`'s circle names nothing.
 */
export const mergedRadius = (keep: NamedPlace, other: NamedPlace) =>
  Math.min(MAX_RADIUS, Math.max(keep.radius, Math.ceil(distance(keep, other) + other.radius)))

/**
 * The place `otherId` merged into `keepId` as the list holds them now: the kept one keeps its name and grows over the
 * other's circle, the other goes and the places kept apart from it stay apart from the kept one. The list as it is
 * when either is gone.
 */
export function merged(list: PlaceList, keepId: string, otherId: string): PlaceList {
  const keep = list.places.find(({ id }) => id === keepId)
  const other = list.places.find(({ id }) => id === otherId)
  if (!keep || !other) return list
  const grown = withoutPlace(withPlace(list, { ...keep, radius: mergedRadius(keep, other) }), otherId)
  return apartFrom(list, otherId)
    .filter((id) => id !== keepId)
    .reduce((next, id) => withApart(next, keepId, id), grown)
}
