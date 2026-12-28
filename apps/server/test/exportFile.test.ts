import assert from "node:assert/strict"
import { test } from "node:test"
import { exportFile, exportRow, yearNote } from "../web/src/history/exportFile.ts"
import { type Point, UNKNOWN } from "../web/src/history/points.ts"
import { timelineOf, type TripEntry } from "../web/src/history/timeline.ts"

const START = Date.UTC(2026, 10, 16, 7) / 1000

function point(minute: number, north: number, values: Partial<Point> = {}): Point {
  return {
    time: 0,
    lat: 481_371_540 + north * 10_000,
    lon: 115_761_240,
    accuracy: 9,
    altitude: 520,
    speed: 140,
    bearing: 2705,
    battery: 91,
    batteryStatus: 2,
    zone: 0,
    note: 0,
    upload: minute + 1,
    at: START + minute * 60,
    zoneName: "Europe/Berlin",
    noteText: null,
    ...values
  }
}

test("a point leaves in the app's export units, and an unknown value as no value instead of a number", () => {
  assert.deepEqual(exportRow(point(0, 0, { noteText: "deer" })), {
    timestamp: START,
    latitude: 48.137154,
    longitude: 11.576124,
    accuracy: 9,
    altitude: 520,
    speed: 1.4,
    bearing: 270.5,
    battery: 91,
    batteryStatus: 2,
    note: "deer"
  })
  const unknown = exportRow(point(0, 0, { speed: UNKNOWN, batteryStatus: UNKNOWN, altitude: UNKNOWN }))
  assert.equal(unknown.speed, null)
  assert.equal(unknown.batteryStatus, null)
  assert.equal(unknown.altitude, null)
})

/** Two drives of ten minutes, an hour apart, on one day. */
function drives(day: number) {
  const at = (minute: number, north: number) => point(day * 1440 + minute, north)
  const points = [
    ...Array.from({ length: 11 }, (_, i) => at(i, i * 5)),
    ...Array.from({ length: 11 }, (_, i) => at(70 + i, 50 - i * 5))
  ]
  return timelineOf(points)
    .entries.filter((entry): entry is TripEntry => entry.kind === "trip")
    .map((entry) => entry.trip)
}

test("trips are numbered through the whole range, so a week's file has no two trips of the same number", () => {
  const trips = [...drives(0), ...drives(1)]
  assert.deepEqual(
    trips.map((trip) => trip.index),
    [1, 2, 1, 2]
  )
  const file = exportFile("geojson", trips, { from: "2026-11-16", to: "2026-11-22" })
  const numbers = new Set(
    JSON.parse(file.text).features.map((feature: { properties: { trip: number } }) => feature.properties.trip)
  )
  assert.deepEqual([...numbers], [1, 2, 3, 4])
  assert.equal(file.name, "colota_trips_2026-11-16_2026-11-22.geojson")
  assert.equal(file.type, "application/geo+json")
})

test("a day's file is named as the app names it, with the date once", () => {
  const file = exportFile("gpx", drives(0), { from: "2026-11-16", to: "2026-11-16" })
  assert.equal(file.name, "colota_trips_2026-11-16.gpx")
  assert.equal(file.text.match(/<trk>/g)?.length, 2)
})

test("one trip of a day keeps the number and colour the day gives it, as the day's own file has them", () => {
  const [, second] = drives(0)
  const file = exportFile("geojson", [second], { from: "2026-11-16", to: "2026-11-16" })
  const numbers = new Set(
    JSON.parse(file.text).features.map((feature: { properties: { trip: number } }) => feature.properties.trip)
  )

  assert.deepEqual([...numbers], [2])
  assert.match(exportFile("kml", [second], { from: "2026-11-16", to: "2026-11-16" }).text, /ff81b910/i)
  assert.equal(file.name, "colota_trips_2026-11-16.geojson")
})

test("a trip's page saves its trip under the trip's number and date, as the app's Trip detail names it", () => {
  const [, second] = drives(0)

  assert.equal(
    exportFile("gpx", [second], { from: "2026-11-16", to: "2026-11-16" }, true).name,
    "colota_trip2_2026-11-16.gpx"
  )
})

test("a year, whose points are thinned, says where the whole history can be exported", () => {
  assert.match(yearNote({ from: "2026-01-01", to: "2026-12-31" })!, /Export your whole history/)
  assert.equal(yearNote({ from: "2026-11-01", to: "2026-11-30" }), undefined)
})
