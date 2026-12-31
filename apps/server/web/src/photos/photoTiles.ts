/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Photo } from "../api/immich.ts"
import type { LngLat } from "../components/features/map/dayLayers.ts"
import type { Entry } from "../history/timeline.ts"
import { isLocated } from "./photosByEntry.ts"

/** Photos at one spot of the map, the first one taken first. */
export type PhotoTile = { at: LngLat; atStay: boolean; photos: Photo[] }

/** How far apart two tiles have to be, in pixels, so that neither covers the other or its count. */
const APART = 72

/**
 * Where the photos of a day go on the map: a stay's all at the stay, a trip's each where it was taken. One of a trip
 * without a location has no spot.
 */
export const photoSpots = (byEntry: ReadonlyMap<Entry, Photo[]>): PhotoTile[] =>
  [...byEntry]
    .flatMap(([entry, photos]): PhotoTile[] =>
      entry.kind === "stay"
        ? [{ at: [entry.longitude, entry.latitude], atStay: true, photos }]
        : photos
            .filter(isLocated)
            .map((photo) => ({ at: [photo.longitude, photo.latitude], atStay: false, photos: [photo] }))
    )
    .toSorted((a, b) => Number(b.atStay) - Number(a.atStay))

/**
 * The tiles for `spots`, those too close to an earlier one joined to it, so a stay keeps its own. `project` gives a
 * spot's pixels on the map.
 */
export function photoTiles(spots: readonly PhotoTile[], project: (at: LngLat) => { x: number; y: number }) {
  const tiles: { x: number; y: number; tile: PhotoTile }[] = []
  for (const spot of spots) {
    const { x, y } = project(spot.at)
    const near = tiles.find((other) => Math.abs(other.x - x) < APART && Math.abs(other.y - y) < APART)
    if (near) near.tile = { ...near.tile, photos: [...near.tile.photos, ...spot.photos] }
    else tiles.push({ x, y, tile: spot })
  }
  return tiles.map(({ tile }) => ({ ...tile, photos: tile.photos.toSorted((a, b) => a.takenAt - b.takenAt) }))
}
