import assert from "node:assert/strict"
import { test } from "node:test"
import type { Point } from "../web/src/history/points.ts"
import { rangeDaysOf } from "../web/src/history/rangeDays.ts"
import { timelineOf } from "../web/src/history/timeline.ts"

const HOME = [52.52, 13.405]
const OFFICE = [52.545, 13.36]

const point = (at: number, [lat, lon]: number[]) =>
  ({ at, lat: Math.round(lat * 1e7), lon: Math.round(lon * 1e7), zoneName: "Europe/Berlin" }) as Point

/** A commute from home to the office, or between others, that starts at `hour` UTC on a day in Berlin. */
function commute(date: string, hour: number, from = HOME, to = OFFICE): Point[] {
  const start = Date.parse(`${date}T00:00:00Z`) / 1000 + hour * 3600
  const points = [0, 20, 40].map((minute) => point(start + minute * 60, from))
  for (let minute = 60; minute <= 90; minute++) {
    const f = (minute - 60) / 30
    points.push(point(start + minute * 60, [from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f]))
  }
  points.push(...[110, 130].map((minute) => point(start + minute * 60, to)))
  return points
}

test("a range lists only the days with points, newest first, each cut into trips on its own as the app's summary does", () => {
  const monday = commute("2026-11-30", 6)
  const wednesday = commute("2026-12-02", 6)

  const found = rangeDaysOf([...monday, ...wednesday])

  assert.deepEqual(
    found.days.map((day) => [day.date, day.trips]),
    [
      ["2026-12-02", 1],
      ["2026-11-30", 1]
    ]
  )
  const single = timelineOf(monday)
  assert.equal(found.distance, single.distance * 2)
  assert.equal(found.moving, single.moving * 2)
})

test("days follow the points' own zone, so a trip late in the UTC evening lands on the next local day", () => {
  const found = rangeDaysOf(commute("2026-11-30", 23))

  assert.deepEqual(
    found.days.map((day) => day.date),
    ["2026-12-01"]
  )
})

test("the map gets every trip and stay once, each naming its day, so picking one on the map picks its day", () => {
  const found = rangeDaysOf([...commute("2026-11-30", 6), ...commute("2026-12-02", 6)])

  assert.deepEqual(
    found.entries.map((entry, i) => [found.days[found.dayOf[i]].date, entry.kind]),
    [
      ["2026-12-02", "stay"],
      ["2026-12-02", "trip"],
      ["2026-12-02", "stay"],
      ["2026-11-30", "stay"],
      ["2026-11-30", "trip"],
      ["2026-11-30", "stay"]
    ]
  )
})

test("a trip over local midnight counts in part on each day, as the app's summary counts it", () => {
  // 21:45 UTC is 22:45 in Berlin, so the trip runs from 23:45 to 00:15 local.
  const found = rangeDaysOf(commute("2026-11-30", 21.75))

  assert.deepEqual(
    found.days.map((day) => [day.date, day.trips]),
    [
      ["2026-12-01", 1],
      ["2026-11-30", 1]
    ]
  )
})

test("places without a name count across the range from its oldest day, so one visited on two days counts once", () => {
  // Wednesday goes the other way, so the day view would number the office 1 there and home 2.
  const { entries } = rangeDaysOf([...commute("2026-11-30", 6), ...commute("2026-12-02", 6, OFFICE, HOME)])

  // The newest day comes first.
  assert.deepEqual(
    entries.flatMap((entry) => (entry.kind === "stay" ? [entry.place] : [])),
    [2, 1, 1, 2]
  )
  const home = { id: "A", name: "Home", latitude: HOME[0], longitude: HOME[1], radius: 75, added: 0 }
  const named = rangeDaysOf([...commute("2026-11-30", 6), ...commute("2026-12-02", 6, OFFICE, HOME)], [home])
  assert.deepEqual(
    named.entries.flatMap((entry) => (entry.kind === "stay" ? [[entry.name, entry.place]] : [])),
    [
      [null, 1],
      ["Home", null],
      ["Home", null],
      [null, 1]
    ],
    "a place with a name takes no number"
  )
})
