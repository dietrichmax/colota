import assert from "node:assert/strict"
import { test } from "node:test"
import { UNKNOWN } from "../web/src/history/points.ts"
import type { ImportPoint } from "../web/src/import/dawarich.ts"
import { byDay, dayColumns, summaryColumns, withoutHeld } from "../web/src/import/days.ts"

const DAY = 19_700
const point = (at: number, fields: Partial<ImportPoint> = {}): ImportPoint => ({
  at,
  lat: 48.1,
  lon: 11.5,
  accuracy: null,
  altitude: null,
  bearing: null,
  battery: null,
  batteryStatus: null,
  ...fields
})
const start = DAY * 86_400

test("points sort into UTC days, keeping the first of each second as a phone keeps one point a second", () => {
  const { days, repeated } = byDay([
    point(start + 86_400 + 5),
    point(start + 10, { lat: 1 }),
    point(start + 10, { lat: 2 }),
    point(start + 3)
  ])

  assert.deepEqual(
    days.map(({ day, points }) => [day, points.map((kept) => kept.at)]),
    [
      [DAY, [start + 3, start + 10]],
      [DAY + 1, [start + 86_400 + 5]]
    ]
  )
  assert.equal(days[0].points[1].lat, 1)
  assert.equal(repeated, 1)
})

test("points at a second the server holds are left out, whatever else they carry", () => {
  const day = { day: DAY, points: [point(start + 1), point(start + 2), point(start + 3)] }

  assert.deepEqual(
    withoutHeld(day, new Set([start + 2])).points.map((kept) => kept.at),
    [start + 1, start + 3]
  )
})

test("a day block holds the points in FORMATS.md's units, numbered from 1, with no speed", () => {
  const columns = dayColumns(
    {
      day: DAY,
      points: [
        point(start + 60, {
          lat: 48.12345678,
          lon: -11.5,
          accuracy: 7.4,
          altitude: 512.6,
          bearing: 90.25,
          battery: 80
        }),
        point(start + 120, { altitude: 1e12, batteryStatus: 2 })
      ]
    },
    "Europe/Berlin"
  )

  assert.deepEqual(columns.zones, ["Europe/Berlin"])
  assert.deepEqual(
    columns.points.map(({ time, lat, lon, accuracy, altitude, speed, bearing, battery, batteryStatus, upload }) => ({
      time,
      lat,
      lon,
      accuracy,
      altitude,
      speed,
      bearing,
      battery,
      batteryStatus,
      upload
    })),
    [
      {
        time: 60,
        lat: 481_234_568,
        lon: -115_000_000,
        accuracy: 7,
        altitude: 513,
        speed: UNKNOWN,
        bearing: 903,
        battery: 80,
        batteryStatus: UNKNOWN,
        upload: 1
      },
      {
        time: 120,
        lat: 481_000_000,
        lon: 115_000_000,
        accuracy: UNKNOWN,
        altitude: UNKNOWN,
        speed: UNKNOWN,
        bearing: UNKNOWN,
        battery: UNKNOWN,
        batteryStatus: 2,
        upload: 2
      }
    ]
  )
})

test("a day's summary stands for every point of the day, so a year counts them all", () => {
  const points = Array.from({ length: 500 }, (_, i) => point(start + i * 30, { lat: 48 + i / 1000 }))

  const summary = summaryColumns({ day: DAY, points }, "UTC")

  assert.ok(summary.points.length < points.length)
  assert.equal(
    summary.points.reduce((sum, kept) => sum + kept.count!, 0),
    points.length
  )
})
