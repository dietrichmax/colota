import assert from "node:assert/strict"
import { test } from "node:test"
import type { Point } from "../web/src/history/points.ts"
import { type Entry, type Stay, timelineOf } from "../web/src/history/timeline.ts"
import { pointsIn, visitSpan, WHOLE_DAY } from "../web/src/history/timeSpan.ts"
import { withoutTrash } from "../web/src/history/trash.ts"

const at = (iso: string, zoneName = "Europe/Berlin") => ({ at: Date.parse(iso) / 1000, zoneName }) as Point
const LATER = "2100-01-01T00:00:00Z"

test("both minutes belong to the span, each read on the clock of the point's own zone", () => {
  const points = [
    at("2026-03-10T07:59:59Z"),
    at("2026-03-10T08:00:00Z"),
    at("2026-03-10T08:30:59Z"),
    at("2026-03-10T08:31:00Z"),
    at("2026-03-10T09:10:00Z", "Europe/London")
  ]

  assert.deepEqual(pointsIn(points, WHOLE_DAY, "09:00", "09:30")?.ranges, [
    [points[1].at, points[2].at],
    [points[4].at, points[4].at]
  ])
  assert.equal(pointsIn(points, WHOLE_DAY, "09:00", "09:30")?.points, 3)
  assert.equal(pointsIn(points, WHOLE_DAY, WHOLE_DAY.from, WHOLE_DAY.to)?.points, 5)
})

test("the hour that comes twice when summer time ends is taken both times, and what lies between stays", () => {
  const points = ["00:10", "00:40", "01:10", "01:40"].map((time) => at(`2026-10-25T${time}:00Z`))

  assert.deepEqual(pointsIn(points, WHOLE_DAY, "02:00", "02:30")?.ranges, [
    [points[0].at, points[0].at],
    [points[2].at, points[2].at]
  ])
})

test("a span without points, with an open end or with its end before its start picks nothing", () => {
  const points = [at("2026-03-10T08:00:00Z")]

  for (const [from, to] of [
    ["10:00", "11:00"],
    ["", "11:00"],
    ["09:00", ""],
    ["10:00", "08:00"]
  ]) {
    assert.equal(pointsIn(points, WHOLE_DAY, from, to), null)
  }
})

const HOME = [52.52, 13.405]
const OFFICE = [52.545, 13.36]
const START = Date.UTC(2026, 10, 30, 5) / 1000
const place = (minute: number, [lat, lon]: number[]) =>
  ({
    at: START + minute * 60,
    lat: Math.round(lat * 1e7),
    lon: Math.round(lon * 1e7),
    zoneName: "Europe/Berlin"
  }) as Point
const drive = (start: number, from: number[], to: number[]) =>
  Array.from({ length: 31 }, (_, i) =>
    place(start + i, [from[0] + ((to[0] - from[0]) * i) / 30, from[1] + ((to[1] - from[1]) * i) / 30])
  )
/** At home, from 07:00 to 07:30 to the office, back from 10:00 to 10:30 and at home until 12:00. */
const day = [
  ...[0, 40].map((minute) => place(minute, HOME)),
  ...drive(60, HOME, OFFICE),
  ...[120, 180].map((minute) => place(minute, OFFICE)),
  ...drive(240, OFFICE, HOME),
  ...[300, 360].map((minute) => place(minute, HOME))
]
const kinds = (entries: Entry[]) => entries.map((entry) => entry.kind)

test("a visit goes with the trips there and back, so nothing left shows where it was", () => {
  const { entries } = timelineOf(day)
  assert.deepEqual(kinds(entries), ["stay", "trip", "stay", "trip", "stay"])
  const [, there, office, back] = entries

  const span = visitSpan(office.kind === "stay" ? office : assert.fail(), there, back)
  const visit = { first: START + 60 * 60, last: START + 270 * 60, trips: 2 }
  assert.deepEqual(span, { from: "07:00", to: "10:30", visit })

  const content = pointsIn(day, span, span.from, span.to)
  const left = withoutTrash(day, [{ content, trashedAt: LATER }])
  assert.equal(left.length, 4)
  assert.deepEqual(kinds(timelineOf(left).entries), ["stay"])
})

test("the first and the last stay of a day go with the one trip beside them, and a day without trips alone", () => {
  const { entries } = timelineOf(day)
  const [home, there] = entries
  const back = entries[3]
  const evening = entries[4]
  const still = timelineOf(day.slice(0, 2)).entries[0]
  if (home.kind !== "stay" || evening.kind !== "stay" || still.kind !== "stay") assert.fail()

  const spans = [visitSpan(home, undefined, there), visitSpan(evening, back, undefined), visitSpan(still)]
  assert.deepEqual(
    spans.map(({ from, to, visit }) => [from, to, visit?.trips]),
    [
      ["06:00", "07:30", 1],
      ["10:00", "12:00", 1],
      ["06:00", "06:40", 0]
    ]
  )
})

test("a visit after a flight west takes its own points only, until the times are changed", () => {
  // The same clock times twice: a morning at home in Berlin, then six hours later the day in New York.
  const berlin = day.map((point) => ({ ...point }))
  const york = day.map((point) => ({ ...point, at: point.at + 6 * 3600 + 600, zoneName: "America/New_York" }))
  const both = [...berlin, ...york]
  const stay = { kind: "stay", start: york[2].at, end: york.at(-1)!.at } as Stay
  const span = visitSpan({ ...stay, startZone: "America/New_York", endZone: "America/New_York" })

  assert.deepEqual(pointsIn(both, span, span.from, span.to)?.ranges, [[york[2].at, york.at(-1)!.at]])
  const [first] = pointsIn(both, span, span.from, "23:00")!.ranges
  assert.ok(first[0] < york[0].at, "a changed time is read on every point's own clock")
})

test("a visit that ends at an earlier clock time than it began still has its points", () => {
  const points = [at("2026-10-25T00:45:00Z"), at("2026-10-25T01:10:00Z"), at("2026-10-25T01:30:00Z")]
  const [start, end] = [points[0].at, points[2].at]
  const span = visitSpan({ start, end, startZone: "Europe/Berlin", endZone: "Europe/Berlin" } as Stay)

  assert.deepEqual([span.from, span.to], ["02:45", "02:30"])
  assert.equal(pointsIn(points, span, span.from, span.to)?.points, 3)
})
