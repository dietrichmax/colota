import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { fromBase64 } from "../web/src/history/bytes.ts"
import type { Point } from "../web/src/history/points.ts"
import {
  contentOf,
  openTrash,
  timesOf,
  type TrashContent,
  type Trashed,
  trashMover,
  withoutTrash
} from "../web/src/history/trash.ts"

const at = (iso: string, zoneName = "UTC") => ({ at: Date.parse(iso) / 1000, zoneName }) as Point
const LATER = "2026-04-01T00:00:00Z"
const days = (from: string, to: string, trashedAt = LATER): Trashed => ({
  content: { kind: "days", from, to, points: 1 },
  trashedAt
})
const times = (ranges: [number, number][], trashedAt = LATER): Trashed => ({
  content: { kind: "span", zone: "UTC", ranges, points: 1 },
  trashedAt
})
/** A point each second from 1 to `count`. */
const seconds = (count: number) => Array.from({ length: count }, (_, i) => ({ at: i + 1, zoneName: "UTC" }) as Point)
const left = (points: Point[], trash: Trashed[]) => withoutTrash(points, trash).map((point) => point.at)

test("a point is trashed by its local date in its own zone, as the app and the phone's purge decide it", () => {
  const aucklandMorning = at("2026-03-09T20:00:00Z", "Pacific/Auckland")
  const berlinEvening = at("2026-03-09T20:00:00Z", "Europe/Berlin")

  const kept = withoutTrash([aucklandMorning, berlinEvening], [days("2026-03-10", "2026-03-10")])

  assert.deepEqual(kept, [berlinEvening])
})

test("days hide their first and last date and every date between, and nothing outside them", () => {
  const points = ["2026-03-01", "2026-03-02", "2026-03-04", "2026-03-05", "2026-03-06"].map((date) =>
    at(`${date}T12:00:00Z`)
  )

  const kept = withoutTrash(points, [days("2026-03-02", "2026-03-04"), days("2026-03-06", "2026-03-06")])

  assert.deepEqual(kept, [points[0], points[3]])
})

test("a trashed today fills again with what the phone records afterwards, so tracking isn't lost for the day", () => {
  const morning = at("2026-03-10T08:00:00Z")
  const afternoon = at("2026-03-10T15:00:00Z")

  const kept = withoutTrash([morning, afternoon], [days("2026-03-10", "2026-03-10", "2026-03-10T12:00:00.500Z")])

  assert.deepEqual(kept, [afternoon])
})

test("times hide their first and last second and every point between, also where entries overlap or nest", () => {
  assert.deepEqual(left(seconds(9), [times([[3, 5]])]), [1, 2, 6, 7, 8, 9])
  assert.deepEqual(left(seconds(9), [times([[7, 7]]), times([[2, 6]]), times([[3, 4]])]), [1, 8, 9])
  assert.deepEqual(
    left(seconds(9), [
      times([
        [8, 9],
        [1, 1]
      ])
    ]),
    [2, 3, 4, 5, 6, 7]
  )
  assert.deepEqual(left(seconds(4), [times([[2, 2]]), days("1970-01-01", "1970-01-01")]), [])
})

test("times hide nothing recorded after they were trashed", () => {
  assert.deepEqual(left(seconds(9), [times([[3, 8]], "1970-01-01T00:00:05.900Z")]), [1, 2, 6, 7, 8, 9])
  assert.deepEqual(left(seconds(4), [times([[3, 4]], "1970-01-01T00:00:02Z")]), [1, 2, 3, 4])
})

test("an entry that doesn't open hides nothing", () => {
  assert.deepEqual(left(seconds(3), [{ content: null, trashedAt: LATER }]), [1, 2, 3])
})

test("a summary's point after a hidden one loses its path, which led over the hidden points", () => {
  const points = seconds(5).map((point) => ({ ...point, path: 100 }))

  assert.deepEqual(
    withoutTrash(points, [times([[2, 3]])]).map((point) => point.path),
    [100, undefined, 100]
  )
})

test("picked points become one range per run, so a point between two of them stays", () => {
  const points = seconds(6).map((point) => ({ ...point, zoneName: "Europe/Berlin", count: point.at === 2 ? 40 : 1 }))

  const content = timesOf("span", points, (point) => [2, 3, 5].includes(point.at))!

  assert.deepEqual(content, {
    kind: "span",
    zone: "Europe/Berlin",
    ranges: [
      [2, 3],
      [5, 5]
    ],
    points: 42
  })
  assert.deepEqual(left(points, [{ content, trashedAt: LATER }]), [1, 4, 6])
  assert.equal(
    timesOf("span", points, () => false),
    null
  )
})

test("a kind from a newer app reads as a time span and hides its points, and broken content hides nothing", () => {
  const fields = { kind: "trip", zone: "UTC", ranges: [[1, 2]], points: 2 }
  const dates = { kind: "days", from: "2026-03-02", to: "2026-03-04", points: 2 }

  assert.deepEqual(contentOf({ ...fields, later: true }), fields)
  assert.deepEqual(contentOf({ ...fields, kind: "place" }), { ...fields, kind: "span" })
  assert.deepEqual(contentOf(dates), dates)
  for (const broken of [
    null,
    [],
    { ...fields, ranges: [] },
    { ...fields, ranges: [[2, 1]] },
    { ...fields, ranges: [[1.5, 2]] },
    { ...fields, ranges: [[1, 8_640_000_000_001]] },
    { ...fields, ranges: [[1, 2, 3]] },
    { ...fields, ranges: Array.from({ length: 501 }, () => [1, 2]) },
    { ...fields, zone: undefined },
    { ...fields, points: -1 },
    { ...dates, from: "2026-03-05" },
    { ...dates, from: "2026-02-30" },
    { ...dates, to: "tomorrow" }
  ]) {
    assert.equal(contentOf(broken), null, JSON.stringify(broken))
  }
})

test("the browser reads the trash of the test vectors, and an entry under another's ID doesn't open", async () => {
  const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8"))
  const stored = fixture.trash.map(({ id, bytes }: { id: string; bytes: string }) => ({
    id,
    sealed: bytes,
    trashedAt: LATER,
    purgeAt: LATER
  }))
  const seed = fromBase64(fixture.seed.seed)

  assert.deepEqual(
    (await openTrash(seed, stored)).map(({ content }) => content),
    fixture.trash.map(({ fields }: { fields: TrashContent }) => fields)
  )
  const swapped = await openTrash(seed, [{ ...stored[0], id: stored[1].id }, stored[1]])
  assert.deepEqual(
    swapped.map(({ content }) => content?.kind),
    [undefined, "days"]
  )
})

test("a failed move tried again keeps its ID, so an answer that got lost leaves one entry, and new points get a new ID", async () => {
  const seed = new Uint8Array(32).fill(7)
  const tries: { id: string; sealed: string }[] = []
  let works = false
  const send = trashMover(seed, async (id, sealed) => {
    tries.push({ id, sealed })
    return works ? { id, sealed, trashedAt: LATER, purgeAt: LATER } : null
  })
  const first = timesOf("span", seconds(3), () => true)!
  const other = timesOf("span", seconds(2), () => true)!

  assert.equal(await send(first), null)
  assert.equal(await send(first), null)
  assert.equal(await send(other), null)
  works = true
  const moved = await send(other)
  await send(other)

  const ids = tries.map(({ id }) => id)
  assert.equal(ids[1], ids[0])
  assert.equal(ids[3], ids[2])
  assert.equal(new Set(ids).size, 3, "the same points moved again after an Undo are a new entry")
  assert.deepEqual(moved, { id: ids[3], content: other, trashedAt: LATER, purgeAt: LATER })
  const [opened] = await openTrash(seed, [{ ...tries[3], trashedAt: LATER, purgeAt: LATER }])
  assert.deepEqual(opened, moved)
})

test("a span of more runs than an entry holds isn't sent, since stored it would hide nothing", async () => {
  const points = seconds(1002)
  const content = timesOf("span", points, (point) => point.at % 2 === 0)!
  const send = trashMover(new Uint8Array(32), async () => assert.fail("sent"))

  assert.equal(content.ranges.length, 501)
  assert.equal(await send(content), null)
})
