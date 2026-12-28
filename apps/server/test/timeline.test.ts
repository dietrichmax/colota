import assert from "node:assert/strict"
import { test } from "node:test"
import type { Point } from "../web/src/history/points.ts"
import { indexAt, type Stay, startTime, timelineOf, tripAt, tripWith } from "../web/src/history/timeline.ts"
import { BOUNDARY_ACTION_MERGE, BOUNDARY_ACTION_SPLIT } from "../../../packages/shared/src/trips.ts"

const HOME = [52.52, 13.405]
const OFFICE = [52.545, 13.36]
const START = Date.UTC(2026, 10, 30, 5) / 1000

const point = (minute: number, [lat, lon]: number[]) =>
  ({
    at: START + minute * 60,
    lat: Math.round(lat * 1e7),
    lon: Math.round(lon * 1e7),
    zoneName: "Europe/Berlin"
  }) as Point

// Stays wander by some 30 m, as GPS fixes of a phone that doesn't move do.
const still = (minute: number, [lat, lon]: number[]) => point(minute, [lat + (minute % 40 ? 3e-4 : -3e-4), lon])

/** A paused phone sends a point every 20 minutes, a moving one every minute: each gap of 15 minutes or more ends a trip. */
function day(): Point[] {
  const points = [0, 20, 40].map((minute) => still(minute, HOME))
  for (let minute = 60; minute <= 90; minute++) {
    const f = (minute - 60) / 30
    points.push(point(minute, [HOME[0] + (OFFICE[0] - HOME[0]) * f, HOME[1] + (OFFICE[1] - HOME[1]) * f]))
  }
  points.push(...[110, 130].map((minute) => still(minute, OFFICE)))
  return points
}

const tripsOf = (points: Point[]) =>
  timelineOf(points).entries.flatMap((entry) =>
    entry.kind === "trip" ? [[entry.trip.startTime - START, entry.trip.endTime - START].map((s) => s / 60)] : []
  )

test("the app's trip edits cut the browser's trips: a split starts one mid-drive and a merge carries one over a gap", () => {
  const points = day()
  const at = (minute: number) => points.findIndex((point) => point.at === START + minute * 60)
  points[at(75)] = { ...points[at(75)], edit: { before: START + 74 * 60, action: BOUNDARY_ACTION_SPLIT } }
  points[at(110)] = { ...points[at(110)], edit: { before: START + 90 * 60, action: BOUNDARY_ACTION_MERGE } }

  assert.deepEqual(tripsOf(day()), [[60, 90]])
  assert.deepEqual(tripsOf(points), [
    [60, 74],
    [75, 110]
  ])
})

test("an edit whose point before is gone, as when it's in the trash, changes nothing", () => {
  const points = day().filter((point) => point.at !== START + 74 * 60)
  const after = points.findIndex((point) => point.at === START + 75 * 60)
  points[after] = { ...points[after], edit: { before: START + 74 * 60, action: BOUNDARY_ACTION_SPLIT } }

  assert.deepEqual(tripsOf(points), [[60, 90]])
})

test("the trip a point lies on is found at its new start once its first point went to the trash", () => {
  const at = (minute: number) => START + minute * 60
  const { entries } = timelineOf(day().filter((point) => point.at !== at(60)))

  assert.equal(tripWith(entries, at(61))?.startTime, at(61))
  assert.equal(tripWith(entries, at(90))?.startTime, at(61))
  assert.equal(tripWith(entries, at(40)), null, "a point of a stay")
})

test("points gone from the middle of a drive leave a straight line, and two trips once 15 minutes are missing", () => {
  const without = (from: number, to: number) =>
    day().filter((point) => point.at < START + from * 60 || point.at > START + to * 60)

  assert.deepEqual(tripsOf(without(70, 82)), [[60, 90]])
  assert.deepEqual(tripsOf(without(68, 82)), [
    [60, 67],
    [83, 90]
  ])
})

test("a day reads as stays and the trips between them, in order, from the first point to the last", () => {
  const { entries, moving } = timelineOf(day())

  assert.deepEqual(
    entries.map((entry) => entry.kind),
    ["stay", "trip", "stay"]
  )
  const [home, trip, office] = entries
  assert.deepEqual([home.kind === "stay" && home.start, home.kind === "stay" && home.end], [START, START + 60 * 60])
  assert.equal(trip.kind === "trip" && trip.trip.index, 1)
  assert.deepEqual([(office as Stay).start, (office as Stay).end], [START + 90 * 60, START + 130 * 60])
  assert.equal(moving, 30 * 60)
})

test("a stay sits where its points were and counts nothing as distance, so standing still isn't travel", () => {
  const { entries, distance } = timelineOf(day())
  const home = entries[0] as Stay
  const trip = entries[1].kind === "trip" ? entries[1].trip : null

  assert.ok(Math.abs(home.latitude - HOME[0]) < 1e-3 && Math.abs(home.longitude - HOME[1]) < 1e-3)
  assert.equal(home.startZone, "Europe/Berlin")
  assert.equal(distance, trip!.distance)
  assert.ok(distance > 3000 && distance < 5000)
})

test("a day without movement is one stay, and a day without points has no entries", () => {
  const quiet = [0, 20, 40, 60].map((minute) => still(minute, HOME))

  assert.deepEqual(
    timelineOf(quiet).entries.map((entry) => entry.kind),
    ["stay"]
  )
  assert.deepEqual(timelineOf([]), { entries: [], distance: 0, moving: 0, track: [], edits: new Map() })
})

test("a stay ends in the zone of the point that ends it, so the times match the next trip after crossing zones", () => {
  const points = day()
  for (const point of points.slice(-2)) point.zoneName = "Europe/London"

  const office = timelineOf(points).entries[2] as Stay

  assert.deepEqual([office.startZone, office.endZone], ["Europe/Berlin", "Europe/London"])
})

test("coming back to a place gives the stay the place's number again, so home reads as home all day", () => {
  const back = day()
  for (let minute = 150; minute <= 180; minute++) {
    const f = (minute - 150) / 30
    back.push(point(minute, [OFFICE[0] + (HOME[0] - OFFICE[0]) * f, OFFICE[1] + (HOME[1] - OFFICE[1]) * f]))
  }
  back.push(...[200, 220].map((minute) => still(minute, HOME)))

  const stays = timelineOf(back).entries.filter((entry): entry is Stay => entry.kind === "stay")

  assert.deepEqual(
    stays.map((stay) => stay.place),
    [1, 2, 1]
  )
})

test("a stay within a named place's radius takes its name and no number, one beyond it keeps its number", () => {
  const named = (name: string, [latitude, longitude]: number[], radius: number) => ({
    id: "AAAAAAAAAAAAAAAAAAAAAA",
    name,
    latitude,
    longitude,
    radius,
    added: START
  })
  // The office's points wander 33 m from where the place was named.
  const stays = (radius: number) =>
    timelineOf(day(), [named("Office", OFFICE, radius)])
      .entries.filter((entry): entry is Stay => entry.kind === "stay")
      .map((stay) => [stay.place, stay.name])

  assert.deepEqual(stays(75), [
    [1, null],
    [null, "Office"]
  ])
  assert.deepEqual(stays(10), [
    [1, null],
    [2, null]
  ])
})

test("only places without a name are counted, so the first one of a day is Place 1 also after a named one", () => {
  const home = { id: "A", name: "Home", latitude: HOME[0], longitude: HOME[1], radius: 75, added: START }
  const stays = timelineOf(day(), [home]).entries.filter((entry): entry is Stay => entry.kind === "stay")

  assert.deepEqual(
    stays.map((stay) => [stay.name, stay.place]),
    [
      ["Home", null],
      [null, 1]
    ]
  )
})

test("a stay a few hundred metres away is a new place, so the café next to the office keeps its own number", () => {
  const cafe = [OFFICE[0] + 3e-3, OFFICE[1]]
  const points = day()
  for (let minute = 150; minute <= 155; minute++) {
    const f = (minute - 150) / 5
    points.push(point(minute, [OFFICE[0] + (cafe[0] - OFFICE[0]) * f, OFFICE[1]]))
  }
  points.push(...[175, 195].map((minute) => still(minute, cafe)))

  const stays = timelineOf(points).entries.filter((entry): entry is Stay => entry.kind === "stay")

  assert.deepEqual(
    stays.map((stay) => stay.place),
    [1, 2, 3]
  )
})

const north = ([lat, lon]: number[], meters: number) => [lat + meters / 111_195, lon]
// Where day()'s office stay sits: both of its points wander the same way.
const OFFICE_STAY = [OFFICE[0] + 3e-4, OFFICE[1]]

/** Drives out 500 m and back to `to` within 10 minutes, then stays exactly there for 20 minutes. */
function detour(points: Point[], from: number[], to: number[]) {
  const start = points.at(-1)!.at / 60 - START / 60 + 20
  const away = north(from, 500)
  for (let minute = 0; minute <= 10; minute++) {
    const [a, b, f] = minute <= 5 ? [from, away, minute / 5] : [away, to, (minute - 5) / 5]
    points.push(point(start + minute, [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]))
  }
  points.push(...[30, 50].map((minute) => point(start + minute, to)))
}

const placesOf = (points: Point[]) =>
  timelineOf(points)
    .entries.filter((entry): entry is Stay => entry.kind === "stay")
    .map((stay) => stay.place)

test("a stay 70 m from a place is the same place, since a phone standing still drifts that far", () => {
  const points = day()
  detour(points, OFFICE_STAY, north(OFFICE_STAY, 70))

  assert.deepEqual(placesOf(points), [1, 2, 2])
})

test("a stay 150 m from a place is a new place, so the shop across the street gets its own number", () => {
  const points = day()
  detour(points, OFFICE_STAY, north(OFFICE_STAY, 150))

  assert.deepEqual(placesOf(points), [1, 2, 3])
})

test("a place is measured from its first stay, so small steps away don't drag its number down the street", () => {
  const points = day()
  detour(points, OFFICE_STAY, north(OFFICE_STAY, 80))
  detour(points, north(OFFICE_STAY, 80), north(OFFICE_STAY, 160))

  assert.deepEqual(placesOf(points), [1, 2, 2, 3])
})

test("a selection kept by start time stays on its entry when earlier points arrive, and ends when the entry is gone", () => {
  const before = timelineOf(day()).entries
  const trip = startTime(before[1])
  const drive = Array.from({ length: 31 }, (_, i) => point(i - 120, north(HOME, 3000 - i * 100)))
  const after = timelineOf([...drive, ...day()]).entries

  assert.equal(indexAt(before, trip), 1)
  assert.equal(indexAt(after, trip), 2)
  assert.equal(after[0].kind, "trip")
  assert.equal(indexAt(after, trip + 60), null)
  assert.equal(indexAt(after, null), null)
})

test("a trip is found by its first point with the stays on either side, so its page names where it went from and to", () => {
  const { entries } = timelineOf(day())
  const [home, drive, office] = entries

  assert.deepEqual(tripAt(entries, startTime(drive)), { entry: drive, from: home, to: office })
  assert.equal(tripAt(entries, startTime(home)), null, "a stay starting there is no trip")
  assert.equal(tripAt(entries, startTime(drive) + 60), null, "a trip that now starts later is another trip")
})

test("a trip that starts the day's points has no stay before it, and one that ends them none after it", () => {
  const { entries } = timelineOf(day().filter((point) => point.at >= START + 60 * 60 && point.at <= START + 90 * 60))

  assert.deepEqual(
    entries.map((entry) => entry.kind),
    ["trip"]
  )
  assert.deepEqual(tripAt(entries, startTime(entries[0])), { entry: entries[0], from: null, to: null })
})
