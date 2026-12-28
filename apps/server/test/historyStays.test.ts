import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import type { StoredDay } from "../web/src/api/history.ts"
import { fromBase64, toBase64 } from "../web/src/history/bytes.ts"
import { openDays } from "../web/src/history/day.ts"
import { blockKeyOf } from "../web/src/history/keys.ts"
import { dateReader } from "../web/src/history/points.ts"
import { dateOf } from "../web/src/history/range.ts"
import { encodePoints, pack, sealBlock } from "../web/src/history/seal.ts"
import { timelineOf } from "../web/src/history/timeline.ts"
import type { Trashed } from "../web/src/history/trash.ts"
import type { ImportPoint } from "../web/src/import/dawarich.ts"
import { dayColumns } from "../web/src/import/days.ts"
import { historyState, NOTHING_READ, readWholeHistory, type WholeHistory } from "../web/src/places/wholeHistory.ts"
import type { TripEdit } from "../../../packages/shared/src/tripEdits.ts"
import { BOUNDARY_ACTION_MERGE, BOUNDARY_ACTION_SPLIT } from "../../../packages/shared/src/trips.ts"

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8"))
const seed = fromBase64(fixture.seed.seed)
const DAY = 20_430
const trashedDays = (first: number, last: number): Trashed => ({
  content: { kind: "days", from: dateOf(first), to: dateOf(last), points: 1 },
  trashedAt: "2100-01-01T00:00:00Z"
})
const HOME = [52.52, 13.405]
const OFFICE = [52.545, 13.36]

const point = (day: number, minute: number, [lat, lon]: number[]): ImportPoint => ({
  at: day * 86_400 + minute * 60,
  lat,
  lon,
  accuracy: null,
  altitude: null,
  bearing: null,
  battery: 80,
  batteryStatus: 2
})

/**
 * At home until a drive at minute 540, at the office from 570 with a drive back at 1020, and at home until `end`: in
 * Berlin the evening's last points are on the next date.
 */
function workday(day: number, end = 1430): ImportPoint[] {
  const drive = (start: number, from: number[], to: number[]) =>
    Array.from({ length: 31 }, (_, i) =>
      point(day, start + i, [from[0] + ((to[0] - from[0]) * i) / 30, from[1] + ((to[1] - from[1]) * i) / 30])
    )
  return [
    ...[0, 240, 480].map((minute) => point(day, minute, HOME)),
    ...drive(540, HOME, OFFICE),
    ...[600, 800].map((minute) => point(day, minute, OFFICE)),
    ...drive(1020, OFFICE, HOME),
    ...[1100, 1300, 1430].map((minute) => point(day, minute, HOME))
  ].filter(({ at }) => at <= day * 86_400 + end * 60)
}

/** A day's block, or with `counts` its summary, whose points stand for that many recorded points each. */
async function storedDay(
  day: number,
  points: ImportPoint[],
  counts?: number[],
  zone = "Europe/Berlin"
): Promise<StoredDay> {
  const columns = dayColumns({ day, points }, zone)
  const summary = counts !== undefined
  const encoded = summary
    ? { ...columns, points: columns.points.map((point, i) => ({ ...point, count: counts[i], path: 0 })) }
    : columns
  const plaintext = await pack(encodePoints(encoded, summary))
  const header = {
    account: "",
    device: "",
    series: "",
    day,
    first: 1,
    last: points.length,
    kind: summary ? ("summary" as const) : ("day" as const),
    replaces: [],
    sealed: day * 86_400
  }
  const block = toBase64(await sealBlock(await blockKeyOf(seed), header, plaintext))
  return { day, inventory: [{ hash: block.slice(-44), block }] }
}

type Server = { days: StoredDay[]; trash?: Trashed[]; edits?: TripEdit[] | null }

/** Reads what `server` holds on top of `old`, and which UTC days that took. */
async function read({ days, trash = [], edits = [] }: Server, old: WholeHistory = NOTHING_READ) {
  const ranges: number[][] = []
  const listed = days.map(({ day, inventory }) => ({ day, inventory: inventory.map(({ hash }) => ({ hash })) }))
  const state = historyState(listed, trash, edits)
  const history = await readWholeHistory(
    seed,
    old,
    state,
    {
      read: async (from, to) => {
        ranges.push([from - DAY, to - DAY])
        return days.filter(({ day }) => day >= from && day <= to)
      },
      wait: async () => {}
    },
    () => {},
    new AbortController().signal
  )
  return { history, ranges }
}

const total = ({ points }: WholeHistory) => [...points.values()].reduce((sum, count) => sum + count, 0)
const visits = ({ stays }: WholeHistory) => stays.map(({ date, start }) => [date, start])

test("the count adds what each summary point stands for and leaves out the trash, as the history shows it", async () => {
  const noon = (day: number, count: number) => Array.from({ length: count }, (_, i) => point(day, 720 + i, HOME))
  const days = [
    await storedDay(DAY, noon(DAY, 2), [40, 2]),
    await storedDay(DAY + 40, noon(DAY + 40, 3)),
    await storedDay(DAY + 41, noon(DAY + 41, 5))
  ]
  const trash = [trashedDays(DAY + 41, DAY + 41)]

  const { history } = await read({ days, trash })

  assert.equal(total(history), 45)
  assert.deepEqual(history.unreadable, [])
  assert.deepEqual(
    history.stays.map((stay) => stay.date),
    [dateOf(DAY), dateOf(DAY + 40)]
  )
})

test("visits follow the account's trip edits, so they start and end as the day view shows them", async () => {
  const points = workday(DAY)
  const days = [await storedDay(DAY, points)]
  const at = (minute: number) => DAY * 86_400 + minute * 60
  const edits: TripEdit[] = [
    { before: at(554), after: at(555), action: BOUNDARY_ACTION_SPLIT, at: at(1500) },
    // The afternoon's two breaks of recording, so the office is one long trip.
    { before: at(600), after: at(800), action: BOUNDARY_ACTION_MERGE, at: at(1500) },
    { before: at(800), after: at(1020), action: BOUNDARY_ACTION_MERGE, at: at(1500) }
  ]
  const { history } = await read({ days, edits })

  const opened = (await openDays(seed, days)).points
  const localDate = dateReader()
  const dayView = [DAY, DAY + 1].map(dateOf).flatMap((date) =>
    timelineOf(
      opened.filter((point) => localDate(point) === date),
      [],
      edits
    )
      .entries.filter((entry) => entry.kind === "stay")
      .map((stay) => [date, stay.start, stay.end])
  )
  assert.deepEqual(
    history.stays.map(({ date, start, end }) => [date, start, end]),
    dayView
  )
  assert.notDeepEqual(visits(history), visits((await read({ days })).history))
})

for (const zone of ["Europe/Berlin", "America/New_York"]) {
  test(`each change is read on its own and gives what reading everything gives, in ${zone}`, async () => {
    const stored = (day: number, end?: number) => storedDay(day, workday(day, end), undefined, zone)
    const days = await Promise.all(Array.from({ length: 60 }, (_, i) => stored(DAY + i, i === 59 ? 700 : 1430)))
    let { history } = await read({ days })

    async function changes(server: Server, expected: number[][]) {
      const updated = await read(server, history)
      const whole = await read(server)
      assert.deepEqual(updated.ranges, expected)
      assert.deepEqual(updated.history.stays, whole.history.stays)
      assert.equal(total(updated.history), total(whole.history))
      history = updated.history
    }

    await changes({ days }, [])
    // The phone goes on recording today.
    days[59] = await stored(DAY + 59)
    await changes({ days }, [[57, 59]])
    // An import fills a day in the middle.
    days[20] = await stored(DAY + 20, 900)
    await changes({ days }, [[18, 22]])
    const trash = [trashedDays(DAY + 30, DAY + 31)]
    await changes({ days, trash }, [[27, 34]])
    // A drive on its own goes to the trash and comes back.
    const drive: Trashed = {
      content: {
        kind: "trip",
        zone,
        ranges: [[(DAY + 40) * 86_400 + 32_400, (DAY + 40) * 86_400 + 34_200]],
        points: 31
      },
      trashedAt: "2100-01-01T00:00:00Z"
    }
    await changes({ days, trash: [...trash, drive] }, [[38, 42]])
    await changes({ days, trash }, [[38, 42]])
    const at = (minute: number) => (DAY + 10) * 86_400 + minute * 60
    const edits: TripEdit[] = [{ before: at(554), after: at(555), action: BOUNDARY_ACTION_SPLIT, at: at(1500) }]
    await changes({ days, trash, edits }, [[8, 12]])
    await changes({ days, edits }, [[27, 34]])
    // The phone deleted the oldest and the newest day for good.
    await changes({ days: days.slice(1, 59), edits }, [
      [0, 30],
      [31, 59]
    ])
    await changes({ days: [] }, [
      [1, 31],
      [32, 58]
    ])
  })
}

test("a part that doesn't open stays in the note while only the changed days are read, and goes once it opens", async () => {
  const days = [await storedDay(DAY, workday(DAY)), await storedDay(DAY + 40, workday(DAY + 40, 700))]
  const broken = { day: DAY, inventory: [{ hash: "broken", block: toBase64(new Uint8Array(100)) }] }
  const { history } = await read({ days: [broken, days[1]] })
  const later = await storedDay(DAY + 40, workday(DAY + 40))

  const recorded = await read({ days: [broken, later] }, history)
  const opened = await read({ days: [days[0], later] }, recorded.history)

  assert.deepEqual(recorded.ranges, [[38, 40]])
  assert.deepEqual(
    [history, recorded.history, opened.history].map(({ unreadable }) => unreadable),
    [[DAY], [DAY], []]
  )
  assert.deepEqual(opened.history.stays, (await read({ days: [days[0], later] })).history.stays)
})

test("nothing is read again when the trash is emptied or it or an edit names days without history", async () => {
  const days = [await storedDay(DAY, workday(DAY)), await storedDay(DAY + 1, workday(DAY + 1))]
  const entry = { ...trashedDays(DAY, DAY), purgeAt: "2100-01-31T00:00:00Z" }
  const { history } = await read({ days, trash: [entry] })
  const purging = { ...entry, purgeAt: "2100-01-02T00:00:00Z" }
  const early = trashedDays(18_262, 18_263)
  const unreadable: Trashed = { content: null, trashedAt: "2100-01-01T00:00:00Z" }
  // A time in milliseconds, as a faulty app could store it.
  const milliseconds: TripEdit = { before: DAY * 86_400_000, after: DAY * 86_400_000 + 1, action: 1, at: DAY * 86_400 }

  for (const change of [
    { trash: [purging] },
    { trash: [entry, early] },
    { trash: [entry, unreadable] },
    { trash: [entry], edits: [milliseconds] },
    { trash: [entry], edits: null }
  ]) {
    const updated = await read({ days, ...change }, history)
    assert.deepEqual(updated.ranges, [])
    assert.deepEqual(updated.history.stays, history.stays)
  }
  assert.deepEqual((await read({ days, trash: [entry], edits: [milliseconds] })).history.stays, history.stays)
  assert.deepEqual((await read({ days: [], trash: [entry] })).history.stays, [])
})
