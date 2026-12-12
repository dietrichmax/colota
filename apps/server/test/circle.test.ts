import assert from "node:assert/strict"
import { test } from "node:test"
import { haversine } from "../../../packages/shared/src/trips.ts"
import { circleOf } from "../web/src/places/circle.ts"

test("the circle on the map lies the radius from its centre all round, so it shows where a stay takes the name", () => {
  for (const [latitude, longitude] of [
    [52.52, 13.405],
    [-33.87, 151.21],
    [69.65, 18.96]
  ]) {
    const ring = circleOf(latitude, longitude, 75)
    assert.deepEqual(ring[0], ring.at(-1))
    for (const [lon, lat] of ring) assert.ok(Math.abs(haversine(latitude, longitude, lat, lon) - 75) < 0.01)
  }
})
