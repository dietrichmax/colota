import assert from "node:assert/strict"
import { test } from "node:test"
import { averageSpeed, speed, tripLine, tripTitle } from "../web/src/components/features/history/tripText.ts"
import type { Point } from "../web/src/history/points.ts"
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

test("a trip is titled by its number and the stays it joins, by name where a place names them, else by number", () => {
  const { home, trip, office } = day()

  assert.equal(tripTitle(trip, home, office), "Trip 1 · Place 1 to Office")
  assert.equal(tripTitle(trip, office, home), "Trip 1 · Office to Place 1")
})

test("a trip with a stay on one side only names that side, and one with none is just its number", () => {
  const { home, trip, office } = day()

  assert.equal(tripTitle(trip, home, null), "Trip 1 · from Place 1")
  assert.equal(tripTitle(trip, null, office), "Trip 1 · to Office")
  assert.equal(tripTitle(trip, null, null), "Trip 1")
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

test("the line under the title gives the times, distance, duration and average in the day view's own words", () => {
  const { trip } = day()

  assert.match(tripLine(trip), /^.+–.+ · .+ · 30 min · avg \d+ km\/h$/)
})
