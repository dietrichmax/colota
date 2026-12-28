import assert from "node:assert/strict"
import { test } from "node:test"
import { averageSpeed, mergeHint, speed, speedAxis, tripLine } from "../web/src/components/features/history/tripText.ts"
import type { Point } from "../web/src/history/points.ts"
import { shortDate } from "../web/src/utils/dates.ts"
import { type Stay, timelineOf, type TripEntry } from "../web/src/history/timeline.ts"

const START = Date.UTC(2026, 11, 13, 7) / 1000
const at = (minute: number, lat: number) =>
  ({ at: START + minute * 60, lat: Math.round(lat * 1e7), lon: 134_050_000, zoneName: "Europe/Berlin" }) as Point

/** Home, a 30 minute drive north with a 10 minute stop in it, then the office. */
function day() {
  const points = [0, 20, 40].map((minute) => at(minute, 52.52))
  for (let minute = 41; minute <= 55; minute++) points.push(at(minute, 52.52 + (minute - 40) * 2e-3))
  for (let minute = 56; minute <= 65; minute++) points.push(at(minute, 52.55))
  for (let minute = 66; minute <= 70; minute++) points.push(at(minute, 52.55 + (minute - 65) * 2e-3))
  points.push(...[90, 110].map((minute) => at(minute, 52.56)))
  const named = {
    id: "AAAAAAAAAAAAAAAAAAAAAA",
    name: "Office",
    latitude: 52.56,
    longitude: 13.405,
    radius: 100,
    added: 0
  }
  const [home, trip, office] = timelineOf(points, [named]).entries
  return { home: home as Stay, trip: trip as TripEntry, office: office as Stay }
}

test("the line under a trip says its date and the stays it joins, by name or else by number", () => {
  const { home, office } = day()
  const date = shortDate("2026-12-13")

  assert.equal(tripLine("2026-12-13", home, office), `${date} · Place 1 to Office`)
  assert.equal(tripLine("2026-12-13", home, null), `${date} · from Place 1`)
  assert.equal(tripLine("2026-12-13", null, office), `${date} · to Office`)
  assert.equal(tripLine("2026-12-13", null, null), date)
})

test("the way to merge a trip names only the stays that have another trip on their far side", () => {
  const { home, trip, office } = day()
  const other = () => ({ ...trip })

  assert.equal(mergeHint([home, trip, office], trip), "")
  assert.equal(mergeHint([other(), home, trip, office], trip), "To merge it with the trip before, open Place 1.")
  assert.equal(mergeHint([home, trip, office, other()], trip), "To merge it with the trip after, open Office.")
  assert.equal(
    mergeHint([other(), home, trip, office, other()], trip),
    "To merge it with the trip before or after, open Place 1 or Office."
  )
})

test("the speed chart counts from 0 in round steps to a line above the highest speed", () => {
  const kmh = (speed: number) => speedAxis(speed / 3.6)
  assert.deepEqual(kmh(18.2), [0, 10, 20])
  assert.deepEqual(kmh(4.5), [0, 2, 4, 6])
  assert.deepEqual(kmh(131), [0, 50, 100, 150])
  assert.deepEqual(kmh(0.4), [0, 1])
  assert.deepEqual(kmh(3600), [0, 1200, 2400, 3600])
})

test("the average counts the whole trip, stops included, as the app's Trip detail does", () => {
  const { trip } = day()
  const seconds = trip.trip.endTime - trip.trip.startTime

  assert.equal(seconds, 30 * 60, "the stop belongs to the trip")
  assert.equal(averageSpeed(trip), trip.trip.distance / seconds)
})

test("a speed reads in whole km/h, since the web UI is metric", () => {
  assert.equal(speed(0), "0 km/h")
  assert.equal(speed(12.5), "45 km/h")
  assert.equal(speed(27.36), "98 km/h")
  assert.equal(speed(347.3), `${(1250).toLocaleString()} km/h`)
})
