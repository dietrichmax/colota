import assert from "node:assert/strict"
import { test } from "node:test"
import type { Photo } from "../web/src/api/immich.ts"
import type { Entry } from "../web/src/history/timeline.ts"
import { type PhotoTile, photoSpots, photoTiles } from "../web/src/photos/photoTiles.ts"

const stay = (longitude: number, latitude: number) => ({ kind: "stay", longitude, latitude }) as Entry
const trip = { kind: "trip" } as Entry

const photo = (id: string, takenAt: number, at?: [number, number]): Photo => ({
  id,
  takenAt,
  ...(at && { longitude: at[0], latitude: at[1] }),
  camera: true
})

/** The tiles with `scale` pixels to a degree. */
const tilesAt = (spots: PhotoTile[], scale: number) =>
  photoTiles(spots, ([x, y]) => ({ x: x * scale, y: y * scale })).map(({ at, photos }) => ({
    at,
    photos: photos.map(({ id }) => id)
  }))

test("a stay's photos stand at the stay, wherever they were taken", () => {
  const spots = photoSpots(new Map([[stay(11, 48), [photo("near", 1, [11.001, 48]), photo("unlocated", 2)]]]))

  assert.deepEqual(tilesAt(spots, 1e6), [{ at: [11, 48], photos: ["near", "unlocated"] }])
})

test("a trip's photos stand where they were taken, and one without a location isn't on the map", () => {
  const spots = photoSpots(
    new Map([[trip, [photo("bridge", 1, [11, 48]), photo("unlocated", 2), photo("hill", 3, [12, 48])]]])
  )

  assert.deepEqual(tilesAt(spots, 100), [
    { at: [11, 48], photos: ["bridge"] },
    { at: [12, 48], photos: ["hill"] }
  ])
})

test("photos that would cover each other share a tile until the map zooms in", () => {
  const spots = photoSpots(new Map([[trip, [photo("bridge", 1, [11, 48]), photo("hill", 2, [12, 48])]]]))

  assert.deepEqual(tilesAt(spots, 50), [{ at: [11, 48], photos: ["bridge", "hill"] }])
  assert.equal(tilesAt(spots, 100).length, 2)
})

test("a shared tile stands at the stay and shows the photo taken first", () => {
  const spots = photoSpots(
    new Map([
      [trip, [photo("on the way", 1, [11, 48])]],
      [stay(12, 48), [photo("there", 2)]]
    ])
  )

  assert.deepEqual(tilesAt(spots, 50), [{ at: [12, 48], photos: ["on the way", "there"] }])
})
