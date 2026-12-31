import assert from "node:assert/strict"
import { test } from "node:test"
import type { Point } from "../web/src/history/points.ts"
import { whereTaken } from "../web/src/photos/whereTaken.ts"

const CAFE = 48.13
const STUDIO = 48.2

const at = (time: string) => Date.parse(`2026-12-04T${time}Z`) / 1000
const point = (time: string, latitude: number, zoneName = "Europe/Berlin") =>
  ({ at: at(time), lat: latitude * 1e7, lon: 11.5 * 1e7, zoneName }) as Point
const latitudeAt = (points: Point[], time: string, offset: number | null = null) =>
  whereTaken(points, { takenAt: at(time), offset })?.latitude

test("a photo gets the point nearest to it on the local clock", () => {
  const points = [point("07:45:00", CAFE), point("07:53:00", STUDIO)]
  // Berlin is an hour ahead of UTC in December.
  assert.equal(latitudeAt(points, "08:46:00"), CAFE)
  assert.equal(latitudeAt(points, "08:52:00"), STUDIO)
  assert.equal(latitudeAt(points, "07:46:00"), undefined)
})

test("a photo that names its time offset is found with a camera still on another zone's clock", () => {
  const points = [point("07:45:00", CAFE), point("07:53:00", STUDIO)]
  assert.equal(latitudeAt(points, "02:52:00", -5 * 3600), STUDIO)
})

test("a long time without points tells where the user was only when they were at one place", () => {
  const before = point("07:00:00", CAFE)
  assert.equal(latitudeAt([before, point("10:00:00", CAFE + 0.001)], "09:00:00"), CAFE)
  assert.equal(latitudeAt([before, point("10:00:00", STUDIO)], "09:00:00"), undefined)
  assert.equal(latitudeAt([before, point("07:15:00", STUDIO)], "08:01:00"), CAFE)
})

test("a time before the first point or after the last has no location", () => {
  const points = [point("07:45:00", CAFE), point("07:53:00", CAFE)]
  assert.equal(latitudeAt(points, "08:44:59"), undefined)
  assert.equal(latitudeAt(points, "08:53:01"), undefined)
  assert.equal(latitudeAt(points, "08:53:00"), CAFE)
  assert.equal(latitudeAt([], "08:53:00"), undefined)
})
