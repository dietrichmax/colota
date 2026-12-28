import assert from "node:assert/strict"
import { test } from "node:test"
import type { Point } from "../web/src/history/points.ts"
import type { NamedPlace } from "../../../packages/shared/src/places.ts"
import { dateReader } from "../web/src/history/points.ts"
import { timelineOf } from "../web/src/history/timeline.ts"
import { type HistoryStay, stayCollector, visitsOf } from "../web/src/places/visits.ts"

const HOME = [52.52, 13.405]
const OFFICE = [52.545, 13.36]
const START = Date.UTC(2026, 10, 30, 5) / 1000

const point = (day: number, minute: number, [lat, lon]: number[]) =>
  ({
    at: START + day * 86_400 + minute * 60,
    lat: Math.round(lat * 1e7),
    lon: Math.round(lon * 1e7),
    zoneName: "Europe/Berlin"
  }) as Point

/** Home until a drive at minute 60, the office from minute 110: two stays with a trip between them. */
function day(n: number): Point[] {
  const points = [0, 20, 40].map((minute) => point(n, minute, HOME))
  for (let minute = 60; minute <= 90; minute++) {
    const f = (minute - 60) / 30
    points.push(point(n, minute, [HOME[0] + (OFFICE[0] - HOME[0]) * f, HOME[1] + (OFFICE[1] - HOME[1]) * f]))
  }
  points.push(...[110, 130].map((minute) => point(n, minute, OFFICE)))
  return points
}

const place = (id: string, name: string, [latitude, longitude]: number[], radius = 75): NamedPlace => ({
  id,
  name,
  latitude,
  longitude,
  radius,
  added: START
})

function collect(steps: Point[][]) {
  const collector = stayCollector()
  for (const step of steps) collector.add(step)
  return collector.done()
}

test("a date read across two steps is cut as one day, so a step boundary never splits a stay", () => {
  const points = [...day(0), ...day(1)]
  const whole = collect([points])
  const cut = points.findIndex((point) => point.at === START + 70 * 60)

  assert.deepEqual(collect([points.slice(0, cut), points.slice(cut)]), whole)
  assert.deepEqual(
    whole.map((stay) => [stay.date, (stay.start - START) / 60]),
    [
      ["2026-11-30", 0],
      ["2026-11-30", 90],
      ["2026-12-01", 1440],
      ["2026-12-01", 1530]
    ]
  )
})

test("each place's visits are the stays it names, newest first, each with the stay the trip there left", () => {
  const stays = collect([[...day(0), ...day(1)]])
  const home = place("AAAAAAAAAAAAAAAAAAAAAA", "Home", HOME)
  const office = place("BBBBBBBBBBBBBBBBBBBBBA", "Office", OFFICE)
  const lake = place("CCCCCCCCCCCCCCCCCCCCCA", "Lake", [52.4, 13.2])

  const visits = visitsOf(stays, [home, office, lake])

  assert.deepEqual(
    visits.get(home.id)!.map((visit) => visit.date),
    ["2026-12-01", "2026-11-30"]
  )
  assert.deepEqual(visits.get(lake.id), [])
  const [latest] = visits.get(office.id)!
  assert.equal(latest.date, "2026-12-01")
  assert.equal(latest.before?.start, START + 86_400)
  assert.equal(visits.get(home.id)![0].before, null)
})

test("the stay before a visit is called as History calls it: by its name, else by its number among that day's unnamed places", () => {
  const home = place("AAAAAAAAAAAAAAAAAAAAAA", "Home", HOME)
  const office = place("BBBBBBBBBBBBBBBBBBBBBA", "Office", OFFICE)
  const stay = (date: string, [latitude, longitude]: number[]) => ({ date, latitude, longitude }) as HistoryStay
  const [bakery, gym] = [
    [52.53, 13.39],
    [52.5, 13.3]
  ]
  const visits = visitsOf(
    [
      ...[HOME, bakery, OFFICE].map((at) => stay("2026-11-30", at)),
      ...[HOME, gym, OFFICE, HOME, OFFICE].map((at) => stay("2026-12-01", at))
    ],
    [home, office]
  )

  assert.deepEqual(
    visits.get(office.id)!.map(({ date, before }) => [date, before!.name, before!.place]),
    [
      ["2026-12-01", "Home", null],
      ["2026-12-01", null, 1],
      ["2026-11-30", null, 1]
    ]
  )
})

test("a date that comes back after a flight west is cut as one day, as the day view shows it", () => {
  const at = (iso: string, minute: number, [lat, lon]: number[], zoneName: string) =>
    ({
      at: Date.parse(iso) / 1000 + minute * 60,
      lat: Math.round(lat * 1e7),
      lon: Math.round(lon * 1e7),
      zoneName
    }) as Point
  const evening = Array.from({ length: 22 }, (_, i) => at("2026-11-30T20:00:00Z", i * 10, HOME, "Europe/Berlin"))
  const newYork = Array.from({ length: 13 }, (_, i) =>
    at("2026-12-01T01:00:00Z", i * 10, [40.71, -74], "America/New_York")
  )
  const points = [...evening, ...newYork]
  const read = dateReader()
  const dayView = ["2026-11-30", "2026-12-01"].flatMap((date) =>
    timelineOf(points.filter((point) => read(point) === date))
      .entries.filter((entry) => entry.kind === "stay")
      .map((stay) => [date, stay.start])
  )

  assert.deepEqual(
    collect([points]).map((stay) => [stay.date, stay.start]),
    dayView
  )
})
