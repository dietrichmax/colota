import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import type { StoredDay } from "../web/src/api.ts"
import { pointCountingText, unreadablePointsText } from "../web/src/components/features/history/pointText.ts"
import { readWholeHistory } from "../web/src/hooks/useHistoryStays.ts"
import { fromBase64, toBase64 } from "../web/src/history/bytes.ts"
import { blockKeyOf } from "../web/src/history/keys.ts"
import { encodePoints, pack, sealBlock } from "../web/src/history/seal.ts"
import type { ImportPoint } from "../web/src/import/dawarich.ts"
import { dayColumns } from "../web/src/import/days.ts"

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8"))
const seed = fromBase64(fixture.seed.seed)
const SUMMARY_DAY = 20_430
const PLAIN_DAY = SUMMARY_DAY + 40
const TRASHED_DAY = SUMMARY_DAY + 41
const dateOf = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10)

const noonPoints = (day: number, count: number): ImportPoint[] =>
  Array.from({ length: count }, (_, i) => ({
    at: day * 86_400 + 43_200 + i * 60,
    lat: 48.1,
    lon: 11.5,
    accuracy: null,
    altitude: null,
    bearing: null,
    battery: 80,
    batteryStatus: 2
  }))

/** A day's block, or with `counts` its summary, whose points stand for that many recorded points each. */
async function storedDay(day: number, points: ImportPoint[], counts?: number[]): Promise<StoredDay> {
  const columns = dayColumns({ day, points }, "Europe/Berlin")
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
  return { day, inventory: [{ block: toBase64(await sealBlock(await blockKeyOf(seed), header, plaintext)) }] }
}

test("the count adds what each summary point stands for and leaves out the trash, as the history shows it", async () => {
  const days = [
    await storedDay(SUMMARY_DAY, noonPoints(SUMMARY_DAY, 2), [40, 2]),
    await storedDay(PLAIN_DAY, noonPoints(PLAIN_DAY, 3)),
    await storedDay(TRASHED_DAY, noonPoints(TRASHED_DAY, 5))
  ]
  const trash = [{ from: dateOf(TRASHED_DAY), to: dateOf(TRASHED_DAY), trashedAt: "2100-01-01T00:00:00Z" }]

  const read = await readWholeHistory(
    seed,
    { firstDay: SUMMARY_DAY, lastDay: TRASHED_DAY, trash },
    { read: async (from, to) => days.filter(({ day }) => day >= from && day <= to), wait: async () => {} },
    () => {},
    new AbortController().signal
  )

  assert.equal(read.points, 45)
  assert.equal(read.unreadable, 0)
  assert.deepEqual(
    read.stays.map((stay) => stay.date),
    [dateOf(SUMMARY_DAY), dateOf(PLAIN_DAY)]
  )
})

test("while the history is read the row shows how far it got and that the server's limit holds it up", () => {
  assert.equal(pointCountingText(null), "Counting…")
  assert.equal(pointCountingText({ done: 0, total: 0, waitSeconds: null }), "Counting…")
  assert.equal(pointCountingText({ done: 62, total: 124, waitSeconds: null }), "Counting… 50%")
  assert.equal(pointCountingText({ done: 93, total: 124, waitSeconds: 30 }), "Counting… 75%, waiting 30 s")
})

test("parts of the history that don't open are named, since their points are missing from the count", () => {
  assert.equal(
    unreadablePointsText(1),
    "1 part of your history couldn't be opened, so points are missing from the count."
  )
  assert.equal(
    unreadablePointsText(1200),
    `${(1200).toLocaleString()} parts of your history couldn't be opened, so points are missing from the count.`
  )
})
