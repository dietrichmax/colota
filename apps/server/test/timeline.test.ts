import assert from "node:assert/strict"
import { test } from "node:test"
import type { Point } from "../web/src/history/points.ts"
import { type Stay, timelineOf } from "../web/src/history/timeline.ts"

const HOME = [52.52, 13.405]
const OFFICE = [52.545, 13.36]
const START = Date.UTC(2026, 10, 30, 5) / 1000

const point = (minute: number, [lat, lon]: number[]) =>
  ({
    at: START + minute * 60,
    lat: Math.round(lat * 1e7),
    lon: Math.round(lon * 1e7),
    zoneName: "Europe/Berlin"
  }) as Point

// Stays wander by some 30 m, as GPS fixes of a phone that doesn't move do.
const still = (minute: number, [lat, lon]: number[]) => point(minute, [lat + (minute % 40 ? 3e-4 : -3e-4), lon])

/** A paused phone sends a point every 20 minutes, a moving one every minute: each gap of 15 minutes or more ends a trip. */
function day(): Point[] {
  const points = [0, 20, 40].map((minute) => still(minute, HOME))
  for (let minute = 60; minute <= 90; minute++) {
    const f = (minute - 60) / 30
    points.push(point(minute, [HOME[0] + (OFFICE[0] - HOME[0]) * f, HOME[1] + (OFFICE[1] - HOME[1]) * f]))
  }
  points.push(...[110, 130].map((minute) => still(minute, OFFICE)))
  return points
}

test("a day reads as stays and the trips between them, in order, from the first point to the last", () => {
  const { entries, moving, points } = timelineOf(day())

  assert.deepEqual(
    entries.map((entry) => entry.kind),
    ["stay", "trip", "stay"]
  )
  const [home, trip, office] = entries
  assert.deepEqual([home.kind === "stay" && home.start, home.kind === "stay" && home.end], [START, START + 60 * 60])
  assert.equal(trip.kind === "trip" && trip.trip.index, 1)
  assert.deepEqual([(office as Stay).start, (office as Stay).end], [START + 90 * 60, START + 130 * 60])
  assert.equal(moving, 30 * 60)
  assert.equal(points, 36)
})

test("a stay sits where its points were and counts nothing as distance, so standing still isn't travel", () => {
  const { entries, distance } = timelineOf(day())
  const home = entries[0] as Stay
  const trip = entries[1].kind === "trip" ? entries[1].trip : null

  assert.ok(Math.abs(home.latitude - HOME[0]) < 1e-3 && Math.abs(home.longitude - HOME[1]) < 1e-3)
  assert.equal(home.startZone, "Europe/Berlin")
  assert.equal(distance, trip!.distance)
  assert.ok(distance > 3000 && distance < 5000)
})

test("a day without movement is one stay, and a day without points has no entries", () => {
  const quiet = [0, 20, 40, 60].map((minute) => still(minute, HOME))

  assert.deepEqual(
    timelineOf(quiet).entries.map((entry) => entry.kind),
    ["stay"]
  )
  assert.deepEqual(timelineOf([]), { entries: [], distance: 0, moving: 0, points: 0 })
})

test("a stay between two far-apart trips sits where the first ended, not halfway, when nothing was recorded in between", () => {
  const munich = [48.137, 11.575]
  const drive = (from: number, [lat, lon]: number[]) =>
    Array.from({ length: 31 }, (_, i) => point(from + i, [lat + i * 1e-3, lon]))
  const berlinEnd = [HOME[0] + 30e-3, HOME[1]]
  const { entries } = timelineOf([...drive(0, HOME), ...drive(240, munich)])

  assert.deepEqual(
    entries.map((entry) => entry.kind),
    ["trip", "stay", "trip"]
  )
  const stay = entries[1] as Stay
  assert.ok(Math.abs(stay.latitude - berlinEnd[0]) < 1e-6 && Math.abs(stay.longitude - berlinEnd[1]) < 1e-6)
})

test("a stay ends in the zone of the point that ends it, so the times match the next trip after crossing zones", () => {
  const points = day()
  for (const point of points.slice(-2)) point.zoneName = "Europe/London"

  const office = timelineOf(points).entries[2] as Stay

  assert.deepEqual([office.startZone, office.endZone], ["Europe/Berlin", "Europe/London"])
})

test("a day of one point is a stay of no length, so the map still shows where it was", () => {
  const { entries } = timelineOf([point(0, HOME)])

  assert.equal(entries.length, 1)
  assert.deepEqual([(entries[0] as Stay).start, (entries[0] as Stay).end], [START, START])
})
