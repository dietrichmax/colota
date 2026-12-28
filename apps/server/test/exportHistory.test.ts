import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { RequestError } from "../web/src/api/request.ts"
import { fromBase64 } from "../web/src/history/bytes.ts"
import { exportHistory, exportName, type ExportProgress } from "../web/src/history/exportHistory.ts"
import { STEP_DAYS } from "../web/src/history/readHistory.ts"
import type { Trashed } from "../web/src/history/trash.ts"
import { dateOf } from "../web/src/history/range.ts"

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8"))
const DAY = fixture.blocks[0].header.day
// The fixture's last block holds every point of its day; the first is the one it replaced.
const BLOCK = fixture.blocks.at(-1).bytes

const recoveryKey = async () => fromBase64(fixture.seed.seed)

/** The server's answer: the fixture's day when the step holds it, nothing for the others. */
const stored = (from: number, to: number) =>
  from <= DAY && DAY <= to ? [{ day: DAY, inventory: [{ block: BLOCK }] }] : []

const NOW = new Date(2026, 11, 6, 14, 30)

test("the whole history is read a step at a time and written as one file of every point in time order", async () => {
  const asked: number[][] = []
  const progress: ExportProgress[] = []
  const read = async (from: number, to: number) => {
    asked.push([from, to])
    return stored(from, to)
  }

  const result = await exportHistory(
    "csv",
    await recoveryKey(),
    { firstDay: DAY - 40, lastDay: DAY + 5, trash: [] },
    { read, wait: async () => {} },
    (step) => progress.push(step),
    new AbortController().signal,
    NOW
  )

  assert.deepEqual(asked, [
    [DAY - 40, DAY - 40 + STEP_DAYS - 1],
    [DAY - 40 + STEP_DAYS, DAY + 5]
  ])
  const lines = (await result.file.text()).trim().split("\n").slice(1)
  assert.ok(result.points > 0)
  assert.equal(lines.length, result.points)
  assert.deepEqual(
    lines.map((line) => Number(line.split(",")[0])),
    lines.map((_, i) => i)
  )
  const times = lines.map((line) => Number(line.split(",")[1]))
  assert.deepEqual(
    times,
    times.toSorted((a, b) => a - b)
  )
  assert.equal(result.unreadable, 0)
  assert.deepEqual(
    progress.map((step) => step.points),
    [0, 0, result.points],
    "points written so far, which the time left waits for"
  )
  assert.deepEqual(progress.at(-1), { done: 46, total: 46, waitSeconds: null, points: result.points })
  assert.equal(result.name, "colota_export_2026-12-06_1430.csv")
  assert.equal(exportName("geojson", NOW), "colota_export_2026-12-06_1430.geojson")
})

test("trashed dates stay out of the export, since the trash hides them everywhere until it is restored", async () => {
  const exported = async (trash: Trashed[]) =>
    exportHistory(
      "csv",
      await recoveryKey(),
      { firstDay: DAY, lastDay: DAY, trash },
      { read: async (from, to) => stored(from, to), wait: async () => {} },
      () => {},
      new AbortController().signal,
      NOW
    )

  // A UTC day's points lie on the local dates from the one before to the one after.
  const trashed = (from: number, to: number): Trashed => ({
    content: { kind: "days", from: dateOf(from), to: dateOf(to), points: 1 },
    trashedAt: NOW.toISOString()
  })
  const hidden = await exported([trashed(DAY - 1, DAY + 1)])
  const elsewhere = await exported([trashed(DAY + 2, DAY + 2)])

  assert.equal(hidden.points, 0)
  assert.equal((await hidden.file.text()).trim().split("\n").length, 1, "the header alone")
  assert.ok(elsewhere.points > 0)
})

test("a rate limit waits as long as the server asks and reads the same step again, so no days go missing", async () => {
  const waited: number[] = []
  const progress: ExportProgress[] = []
  let calls = 0
  const read = async (from: number, to: number) => {
    if (calls++ === 0) throw new RequestError("GET /api/days", { status: 429, retryAfterSeconds: 7 })
    return stored(from, to)
  }

  const result = await exportHistory(
    "geojson",
    await recoveryKey(),
    { firstDay: DAY, lastDay: DAY, trash: [] },
    { read, wait: async (seconds) => void waited.push(seconds) },
    (step) => progress.push(step),
    new AbortController().signal,
    NOW
  )

  assert.deepEqual(waited, [7])
  const waiting = progress.findIndex((step) => step.waitSeconds === 7)
  assert.deepEqual(
    progress[waiting + 1],
    { done: 0, total: 1, waitSeconds: null, points: 0 },
    "the wait's line goes once it is over, while the same step is read again"
  )
  assert.equal(JSON.parse(await result.file.text()).features.length, result.points)
  assert.ok(result.points > 0)
})

test("any other failure ends the export instead of writing a file with days left out", async () => {
  const read = async () => {
    throw new RequestError("GET /api/days", { status: 500 })
  }

  await assert.rejects(
    exportHistory(
      "csv",
      await recoveryKey(),
      { firstDay: DAY, lastDay: DAY, trash: [] },
      { read, wait: async () => {} },
      () => {},
      new AbortController().signal
    ),
    RequestError
  )
})

test("leaving the page stops the export before the next step is read", async () => {
  const controller = new AbortController()
  const asked: number[] = []
  const read = async (from: number, to: number) => {
    asked.push(from)
    controller.abort()
    return stored(from, to)
  }

  await assert.rejects(
    exportHistory(
      "csv",
      await recoveryKey(),
      { firstDay: DAY - 40, lastDay: DAY, trash: [] },
      { read, wait: async () => {} },
      () => {},
      controller.signal
    ),
    { name: "AbortError" }
  )
  assert.deepEqual(asked, [DAY - 40])
})
