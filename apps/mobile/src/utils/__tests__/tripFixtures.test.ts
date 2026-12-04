import { buildBoundaryOverrideMap, segmentTrips, type BoundaryAction } from "@colota/shared"

interface Case {
  name: string
  points: [number, number, number][]
  overrides: [number, number, BoundaryAction][]
  trips: { start: number; end: number; points: number; distanceMeters: number }[]
}

const fs: { readFileSync: (file: string, encoding: "utf8") => string } = require("fs")
const path: { join: (...parts: string[]) => string } = require("path")

const fixtures: { cases: Case[] } = JSON.parse(
  fs.readFileSync(path.join(__dirname, "../../../../../fixtures/trips/trips.json"), "utf8")
)

// Kotlin's getDailyStats replays the same cases, so the app and the browser show the trips the daily stats count.
describe("fixtures/trips", () => {
  it.each(fixtures.cases.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const points = c.points.map(([latitude, longitude, timestamp]) => ({ latitude, longitude, timestamp }))
    const overrides = buildBoundaryOverrideMap(
      c.overrides.map(([before, after, action]) => ({ before_timestamp: before, after_timestamp: after, action }))
    )

    const trips = segmentTrips(points, undefined, overrides)

    expect(trips.map((t) => ({ start: t.startTime, end: t.endTime, points: t.locationCount }))).toEqual(
      c.trips.map(({ start, end, points: count }) => ({ start, end, points: count }))
    )
    trips.forEach((t, i) => expect(t.distance).toBeCloseTo(c.trips[i].distanceMeters, 2))
  })
})
