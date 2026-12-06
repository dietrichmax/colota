import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { dateReader, type Point } from "../web/src/history/points.ts"
import { thinPoints } from "../web/src/history/thin.ts"
import { timelineOf } from "../web/src/history/timeline.ts"

const DEGREE = 111_195

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

/**
 * Days as a phone records them: a paused phone sends a fix every 20 minutes, one that doesn't pause wanders by some
 * 30 m, a car or a walk gives a fix every second or five on a winding road. The night drive runs over UTC midnight and
 * the evening walk over local midnight.
 */
function days(seed: number): Point[] {
  const next = random(seed)
  const points: Point[] = []
  let at = Date.UTC(2026, 5, 1) / 1000 - 2 * 3600
  let [lat, lon] = [52.52, 13.405]
  let heading = 0
  const fix = (zoneName = "Europe/Berlin") =>
    points.push({ at, lat: Math.round(lat * 1e7), lon: Math.round(lon * 1e7), zoneName } as Point)
  const paused = (minutes: number) => {
    for (let end = at + minutes * 60; at < end; at += 1200) {
      const [jitterLat, jitterLon] = [(next() - 0.5) * 4e-4, (next() - 0.5) * 6e-4]
      points.push({ at, lat: Math.round((lat + jitterLat) * 1e7), lon: Math.round((lon + jitterLon) * 1e7) } as Point)
      points.at(-1)!.zoneName = "Europe/Berlin"
    }
  }
  const still = (minutes: number) => {
    const [homeLat, homeLon] = [lat, lon]
    for (let end = at + minutes * 60; at < end; at += 30) {
      ;[lat, lon] = [homeLat + (next() - 0.5) * 3e-4, homeLon + (next() - 0.5) * 4e-4]
      fix()
    }
    ;[lat, lon] = [homeLat, homeLon]
  }
  const move = (minutes: number, speed: number, every: number) => {
    for (let end = at + minutes * 60; at < end; at += every) {
      heading += (next() - 0.5) * 0.3
      lat += (Math.cos(heading) * speed * every) / DEGREE
      lon += (Math.sin(heading) * speed * every) / (DEGREE * Math.cos((lat * Math.PI) / 180))
      fix()
    }
  }
  const until = (day: number, hours: number) => (Date.UTC(2026, 5, 1 + day) / 1000 - 2 * 3600 + hours * 3600 - at) / 60
  for (let day = 0; day < 3; day++) {
    paused(until(day, 1.8))
    move(20, 12, 1)
    paused(until(day, 7) + next() * 60)
    still(20 + next() * 40)
    move(30 + next() * 20, 14, 1)
    paused(200)
    move(2.5, 1.2, 5)
    still(10)
    move(25 + next() * 10, 1.4, 5)
    paused(240)
    move(40, 12, 1)
    paused(until(day, 23.6))
    move(40, 1.3, 5)
  }
  return points
}

/** Thins each UTC day on its own, as the phone seals one summary block per day, and reads them as the browser does. */
function summaries(points: Point[]): Point[] {
  const localDate = dateReader()
  const byDay = Map.groupBy(points, (point) => Math.floor(point.at / 86_400))
  return [...byDay.values()].flatMap((day) => {
    const track = day.map((point) => ({ latitude: point.lat / 1e7, longitude: point.lon / 1e7, timestamp: point.at }))
    return thinPoints(track, (i) => localDate(day[i])).map(({ index, count, path }, i) => ({
      ...day[index],
      count,
      ...(i > 0 && { path: path / 100 })
    }))
  })
}

const byDate = (points: Point[]) => Map.groupBy(points, dateReader())

for (const seed of [1, 2, 3, 4, 5]) {
  test(`thinned days read as the same trips and stays at their times, with their distance and points (seed ${seed})`, () => {
    const points = days(seed)
    const thinned = summaries(points)
    const [full, thin] = [byDate(points), byDate(thinned)]
    assert.deepEqual([...thin.keys()], [...full.keys()])
    for (const [date, dayPoints] of full) {
      const [want, got] = [timelineOf(dayPoints), timelineOf(thin.get(date)!)]
      assert.equal(got.points, want.points, date)
      assert.equal(got.moving, want.moving, date)
      assert.ok(Math.abs(got.distance - want.distance) < 1, `${date}: ${got.distance} against ${want.distance}`)
      assert.deepEqual(
        got.entries.map((entry) =>
          entry.kind === "stay" ? [entry.start, entry.end] : [entry.trip.startTime, entry.trip.endTime]
        ),
        want.entries.map((entry) =>
          entry.kind === "stay" ? [entry.start, entry.end] : [entry.trip.startTime, entry.trip.endTime]
        ),
        date
      )
      for (const [i, entry] of got.entries.entries()) {
        const other = want.entries[i]
        if (entry.kind !== "stay" || other.kind !== "stay") continue
        assert.equal(entry.place, other.place, date)
        const off = Math.hypot(entry.latitude - other.latitude, entry.longitude - other.longitude) * DEGREE
        assert.ok(off < 25, `${date}: a stay moved ${off} m`)
      }
    }
    assert.ok(thinned.length * 5 < points.length, `kept ${thinned.length} of ${points.length}`)
  })
}

test("a piece keeps the points at its edges, so a trip just over 100 m wide stays a trip", () => {
  const start = Date.UTC(2026, 5, 1, 10) / 1000
  const at = (i: number, east: number) =>
    ({ at: start + i * 5, lat: 525_200_000, lon: 134_050_000 + Math.round(east * 147), zoneName: "UTC" }) as Point
  const points = [at(0, 0), at(1, -15), ...Array.from({ length: 10 }, (_, i) => at(i + 2, (i + 1) * 9))]
  const thinned = summaries(points)

  assert.equal(timelineOf(points).entries.filter((entry) => entry.kind === "trip").length, 1)
  assert.equal(timelineOf(thinned).entries.filter((entry) => entry.kind === "trip").length, 1)
})

test("fixtures/thin pins the rule, so the phone that thins and this reference keep the same points", () => {
  const { cases } = JSON.parse(readFileSync(new URL("../../../fixtures/thin/thin.json", import.meta.url), "utf8"))
  for (const { name, points, kept } of cases as {
    name: string
    points: [number, number, number, string][]
    kept: number[][]
  }[]) {
    const track = points.map(([lat, lon, timestamp]) => ({ latitude: lat / 1e7, longitude: lon / 1e7, timestamp }))
    const got = thinPoints(track, (i) => points[i][3]).map(({ index, count, path }) => [index, count, path])
    assert.deepEqual(got, kept, name)
  }
})
