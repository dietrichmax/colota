import assert from "node:assert/strict"
import { test } from "node:test"
import { dayBarsOf, shareOfDay } from "../web/src/history/dayBars.ts"
import type { Point } from "../web/src/history/points.ts"
import { rangeDaysOf } from "../web/src/history/rangeDays.ts"

const HOME = [52.52, 13.405]
const OFFICE = [52.545, 13.36]

const point = (at: number, [lat, lon]: number[], zoneName = "Europe/Berlin") =>
  ({ at, lat: Math.round(lat * 1e7), lon: Math.round(lon * 1e7), zoneName }) as Point

/** From home to the office, leaving at `hour` UTC: stays at both ends, one trip between. */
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

const WEEK = { from: "2026-11-30", to: "2026-12-06" }

test("a week has a bar for every day, oldest first, and a day without points can't be picked", () => {
  const bars = dayBarsOf(WEEK, rangeDaysOf([...commute("2026-11-30", 6), ...commute("2026-12-02", 6)]).days)

  assert.deepEqual(
    bars.map((bar) => [bar.date, bar.active]),
    [
      ["2026-11-30", true],
      ["2026-12-01", false],
      ["2026-12-02", true],
      ["2026-12-03", false],
      ["2026-12-04", false],
      ["2026-12-05", false],
      ["2026-12-06", false]
    ]
  )
})

test("places count across the range from its oldest day, so a number on the map is the place beside the bars", () => {
  // Wednesday goes the other way, so the day view would number the office 1 there and home 2.
  const found = rangeDaysOf([...commute("2026-11-30", 6), ...commute("2026-12-02", 6, OFFICE, HOME)])

  const [monday, , wednesday] = dayBarsOf(WEEK, found.days)

  const places = (bar: typeof monday) => bar.segments.flatMap((s) => (s.kind === "stay" ? [s.place] : []))
  assert.deepEqual(places(monday), [1, 2])
  assert.deepEqual(places(wednesday), [2, 1])
  // The map lists the newest day first.
  const onMap = found.entries.flatMap((entry) => (entry.kind === "stay" ? [entry.place] : []))
  assert.deepEqual(onMap, [2, 1, 1, 2])
})

test("a segment sits at the local time of day in the point's own zone, so the bar reads as the phone's clock did", () => {
  // 06:00 UTC is 07:00 in Berlin in winter.
  const [monday] = dayBarsOf(WEEK, rangeDaysOf(commute("2026-11-30", 6)).days)

  assert.equal(monday.segments[0].from, 7 / 24)
  assert.equal(shareOfDay(Date.parse("2026-07-01T06:00:00Z") / 1000, "Europe/Berlin"), 8 / 24)
  assert.equal(shareOfDay(Date.parse("2026-07-01T06:00:00Z") / 1000, "Asia/Kolkata"), 11.5 / 24)
})

test("the longest stay names the day beside its bar", () => {
  const [monday] = dayBarsOf(WEEK, rangeDaysOf(commute("2026-11-30", 6)).days)

  // An hour at home until the trip's first point, 40 minutes at the office after its last.
  assert.deepEqual(monday.longest, { seconds: 60 * 60, place: 1, name: null })
})

test("a named place titles its stays beside the bars, so the bars read as the list does", () => {
  const office = { id: "AAAAAAAAAAAAAAAAAAAAAA", name: "Office", latitude: OFFICE[0], longitude: OFFICE[1], radius: 75 }
  const [monday] = dayBarsOf(WEEK, rangeDaysOf(commute("2026-11-30", 6), [{ ...office, added: 0 }]).days)

  assert.deepEqual(
    monday.segments.flatMap((s) => (s.kind === "stay" ? [[s.place, s.name]] : [])),
    [
      [1, null],
      [2, "Office"]
    ]
  )
})
