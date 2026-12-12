import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { dayEntriesOf, placeAt } from "../../../packages/shared/src/stays.ts"
import {
  type BoundaryAction,
  buildBoundaryOverrideMap,
  DEFAULT_GAP_SECONDS,
  segmentTrips
} from "../../../packages/shared/src/trips.ts"

type Place = { name: string; latitude: number; longitude: number; radius: number }
type Case = {
  name: string
  points: [number, number, number][]
  overrides: [number, number, BoundaryAction][]
  places: Place[]
  entries: unknown[]
}

const { cases } = JSON.parse(readFileSync(new URL("../../../fixtures/stays/stays.json", import.meta.url), "utf8")) as {
  cases: Case[]
}

// The browser cuts stays and names them by this rule, so a change that leaves a case behind fails here.
for (const { name, points, overrides, places, entries } of cases) {
  test(name, () => {
    const track = points.map(([latitude, longitude, timestamp]) => ({ latitude, longitude, timestamp }))
    const edits = buildBoundaryOverrideMap(
      overrides.map(([before, after, action]) => ({ before_timestamp: before, after_timestamp: after, action }))
    )
    const day = dayEntriesOf(track, segmentTrips(track, DEFAULT_GAP_SECONDS, edits)).map((entry) =>
      entry.kind === "trip"
        ? { trip: { start: entry.trip.startTime, end: entry.trip.endTime } }
        : {
            stay: {
              start: entry.stay.from.timestamp,
              end: entry.stay.to.timestamp,
              latitude: Number(entry.stay.latitude.toFixed(7)),
              longitude: Number(entry.stay.longitude.toFixed(7)),
              place: placeAt(entry.stay, places)?.name ?? null
            }
          }
    )
    assert.deepEqual(day, entries)
  })
}
