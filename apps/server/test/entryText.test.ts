import assert from "node:assert/strict"
import { test } from "node:test"
import {
  describe,
  distance,
  duration,
  endOf,
  line,
  mapName,
  startOf
} from "../web/src/components/features/history/entryText.ts"
import { type Point, zoneOf } from "../web/src/history/points.ts"
import { type Entry, timelineOf } from "../web/src/history/timeline.ts"

const START = Date.UTC(2026, 10, 30, 5) / 1000
const at = (minute: number, lat: number, zoneName: string) =>
  ({ at: START + minute * 60, lat: Math.round(lat * 1e7), lon: 134_050_000, zoneName }) as Point

const clockIn = (minute: number, zone: string) =>
  new Date((START + minute * 60) * 1000).toLocaleTimeString(undefined, { timeStyle: "short", timeZone: zone })

/** A stay in Berlin, then a 30 minute drive north that ends after the phone moved to London's zone. */
function entries(): Entry[] {
  const points = [at(0, 52.52, "Europe/Berlin"), at(20, 52.52, "Europe/Berlin"), at(40, 52.52, "Europe/Berlin")]
  for (let minute = 41; minute <= 70; minute++)
    points.push(at(minute, 52.52 + (minute - 40) * 1e-3, minute < 70 ? "Europe/Berlin" : "Europe/London"))
  return timelineOf(points).entries
}

test("a duration reads in minutes under an hour and in hours and minutes above, rounded down as in the app", () => {
  assert.equal(duration(59), "0 min")
  assert.equal(duration(59 * 60 + 59), "59 min")
  assert.equal(duration(2 * 3600 + 9 * 60), "2 h 9 min")
})

test("a duration drops its minutes from 100 h on, so a year on trips still fits its stat tile", () => {
  assert.equal(duration(99 * 3600 + 59 * 60), "99 h 59 min")
  assert.equal(duration(353 * 3600 + 20 * 60), "353 h")
  assert.equal(duration(353 * 3600 + 40 * 60), "353 h")
})

test("a distance drops its decimal from 100 km on, so a week with a flight still fits its stat tile on one line", () => {
  const km = (value: number, digits: number) =>
    `${value.toLocaleString(undefined, { maximumFractionDigits: digits })} km`
  assert.equal(distance(999), "999 m")
  assert.equal(distance(99_950), km(99.95, 1))
  assert.equal(distance(2_813_800), km(2814, 0))
})

test("an entry starts and ends in the zone of its own first and last point, as the phone saw it", () => {
  const [stay, trip] = entries()

  assert.equal(startOf(stay), clockIn(0, "Europe/Berlin"))
  assert.equal(endOf(stay), clockIn(40, "Europe/Berlin"))
  assert.equal(startOf(trip), clockIn(40, "Europe/Berlin"))
  assert.equal(endOf(trip), clockIn(70, "Europe/London"))
})

test("a stay is named by its place number and a trip by its index, matching the marks on the map", () => {
  const [stay, trip] = entries()

  assert.equal(describe(stay).title, "Place 1")
  assert.equal(describe(trip).title, "Trip 1")
  assert.equal(describe(stay).time, startOf(stay))
})

test("a stay at a named place takes its name instead of its number", () => {
  const [stay] = entries()

  assert.equal(describe({ ...stay, name: "Home" } as Entry).title, "Home")
})

test("a name under a ring is cut at 24 characters with an ellipsis, counting a flag as one, so it never runs across the map or splits a character", () => {
  assert.equal(mapName("Home"), "Home")
  assert.equal(mapName("a".repeat(24)), "a".repeat(24))
  assert.equal(mapName("a".repeat(25)), `${"a".repeat(23)}…`)
  assert.equal(mapName(`${"🇩🇪".repeat(24)}x`), `${"🇩🇪".repeat(23)}…`)
})

test("a card's line wraps only after a dot, so a time, a distance or a duration never splits over two lines", () => {
  assert.equal(
    line("7:20 PM", "until 11:44 PM", "4 h 23 min"),
    "7:20\u00a0PM\u00a0· until\u00a011:44\u00a0PM\u00a0· 4\u00a0h\u00a023\u00a0min"
  )
})

test("a zone is tested once and not for every point, because a range asks for thousands", (t) => {
  const build = t.mock.method(Intl, "DateTimeFormat")

  assert.equal(zoneOf(at(0, 52.52, "Asia/Tokyo")), "Asia/Tokyo")
  assert.equal(zoneOf(at(1, 52.52, "Asia/Tokyo")), "Asia/Tokyo")
  assert.equal(zoneOf(at(0, 52.52, "Mars/Base")), "UTC")
  assert.equal(zoneOf(at(1, 52.52, "Mars/Base")), "UTC")

  assert.equal(build.mock.callCount(), 2)
})
