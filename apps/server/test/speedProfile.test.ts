import assert from "node:assert/strict"
import { test } from "node:test"
import { type Point, UNKNOWN } from "../web/src/history/points.ts"
import { pointAt, speedProfile } from "../web/src/history/speedProfile.ts"
import { type TrackPoint, trackPoint } from "../web/src/history/timeline.ts"
import { haversine } from "../../../packages/shared/src/trips.ts"

const START = Date.UTC(2026, 11, 13, 7) / 1000

/** A point `second`s into the trip, `north` thousandths of a degree up, with its stored speed in m/s or none. */
const at = (second: number, north: number, speed: number | null) =>
  trackPoint({
    at: START + second,
    lat: 525_200_000 + north * 10_000,
    lon: 134_050_000,
    speed: speed === null ? UNKNOWN : speed * 100,
    zoneName: "Europe/Berlin"
  } as Point)

const perSecond = (from: TrackPoint, to: TrackPoint) =>
  haversine(from.latitude, from.longitude, to.latitude, to.longitude) / (to.timestamp - from.timestamp)

test("a trip stored every 30 s gets one value per point, not 120 with gaps", () => {
  const points = [5, 10, 15, 20, 25, 30].map((speed, i) => at(i * 30, i, speed))

  assert.deepEqual(speedProfile(points, 120), {
    values: [5, 10, 15, 20, 25, 30],
    max: 30,
    derived: false,
    speeds: [5, 10, 15, 20, 25, 30]
  })
})

test("a sample without a speed in its share of the time sits on the line between its neighbours, as in the app", () => {
  const points = [at(0, 0, 10), at(50, 1, 20), at(150, 2, 30), at(350, 3, 40), at(400, 4, 50)]

  assert.deepEqual(speedProfile(points, 4), {
    values: [15, 30, 37.5, 45],
    max: 50,
    derived: false,
    speeds: [10, 20, 30, 40, 50]
  })
})

test("the highest speed is the fastest point, not the fastest sample, as the app's max reads", () => {
  const points = [at(0, 0, 10), at(10, 1, 90), at(20, 2, 10), at(30, 3, 10)]
  const { values, max } = speedProfile(points, 1)

  assert.deepEqual(values, [30])
  assert.equal(max, 90)
})

test("speeds worked out from time and distance fill the line, and the first point's missing one takes its neighbour's", () => {
  const points = [at(0, 0, null), at(60, 5, null), at(120, 10, null), at(180, 15, null)]
  const [first, second, third] = [
    perSecond(points[0], points[1]),
    perSecond(points[1], points[2]),
    perSecond(points[2], points[3])
  ]
  const early = (first + second) / 2

  assert.deepEqual(speedProfile(points, 120), {
    values: [early, early, third],
    max: Math.max(first, second, third),
    derived: true,
    speeds: [null, first, second, third]
  })
})

test("under three speeds there is nothing to chart", () => {
  assert.deepEqual(speedProfile([at(0, 0, 10), at(30, 1, 20)], 120).values, [])
})

test("a sample stands for the point whose speed it shows, so the map marks where the trip went that fast", () => {
  const points = [at(0, 0, 10), at(60, 1, 20), at(200, 2, 30), at(300, 3, 40), at(400, 4, 50)]
  const { values } = speedProfile(points, 5)

  assert.deepEqual(
    values.map((_, i) => pointAt(points, i, values.length).point.speed / 100),
    values
  )
})
