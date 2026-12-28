import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import type { StoredDay, UploadResult } from "../web/src/api/history.ts"
import { RequestError } from "../web/src/api/request.ts"
import { fromBase64, jsonOf, unframe } from "../web/src/history/bytes.ts"
import { openDays } from "../web/src/history/day.ts"
import { openExport } from "../web/src/import/dawarich.ts"
import { afterPause, monthRows, type Tallies, totalOf } from "../web/src/import/progress.ts"
import { ImportStopped, type ImportTarget, runImport, survey } from "../web/src/import/run.ts"
import { zipOf } from "./zip.ts"

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8"))
const seed = () => fromBase64(fixture.seed.seed)
const NOW = Date.UTC(2026, 11, 10) / 1000
const DAY = 19_700
const IMPORT_ID = "AAAAAAAAAAAAAAAAAAAAAA=="

const line = (at: number, lat = 48.1) => JSON.stringify({ timestamp: at, latitude: lat, longitude: 11.5 })
/** Points every `step` seconds from the start of `day` for `count` points. */
const points = (day: number, count: number, step = 60) =>
  Array.from({ length: count }, (_, i) => line(day * 86_400 + i * step, 48 + i / 10_000))

async function exportOf(files: string[][]) {
  const file = zipOf([
    { name: "manifest.json", text: JSON.stringify({ format_version: 1 }) },
    ...files.map((lines, i) => ({ name: `points/${i}.jsonl`, text: lines.join("\n") }))
  ])
  return { file, entries: await openExport(file) }
}

type Header = { device: string; series: string; day: number; kind: string; first: number; last: number }

/** Colota Server as far as an import sees it: blocks stored by day, read back by range. */
function server() {
  const blocks: string[] = []
  const batches: string[][] = []
  const headerOf = (block: string) => jsonOf<Header>(unframe(fromBase64(block), 3)[0])
  return {
    blocks,
    batches,
    headerOf,
    read: async (from: number, to: number): Promise<StoredDay[]> => {
      const days = new Map<number, string[]>()
      for (const block of blocks) {
        const { day, kind } = headerOf(block)
        if (day >= from && day <= to && kind !== "summary") days.set(day, [...(days.get(day) ?? []), block])
      }
      return [...days].map(([day, stored]) => ({ day, inventory: stored.map((block) => ({ block })) }))
    },
    upload: async (sent: string[]): Promise<UploadResult[]> => {
      batches.push(sent)
      blocks.push(...sent)
      return sent.map(() => "stored")
    }
  }
}

function targetOf(stored: ReturnType<typeof server>, changes: Partial<ImportTarget> = {}): ImportTarget {
  return {
    seed: seed(),
    account: fixture.account,
    device: IMPORT_ID,
    zone: "Europe/Berlin",
    read: stored.read,
    upload: stored.upload,
    wait: async () => {},
    ...changes
  }
}

/** Runs the import into `reports`, which keeps each file's last tally, as the page does. */
const run = async (
  { file, entries }: Awaited<ReturnType<typeof exportOf>>,
  target: ImportTarget,
  { from = 0, signal = new AbortController().signal, reports = new Map() as Tallies } = {}
) => {
  await runImport(file, entries, from, target, signal, (entry, months) => reports.set(entry, months), NOW)
  return reports
}

test("every point of the export opens again from the server, one day block and one summary per UTC day", async () => {
  const exported = await exportOf([points(DAY, 30), [...points(DAY + 1, 20), ...points(DAY + 40, 10)]])
  const stored = server()

  const reports = await run(exported, targetOf(stored))

  const headers = stored.blocks.map(stored.headerOf)
  assert.deepEqual(
    headers.map(({ day, kind }) => `${day} ${kind}`).sort(),
    [DAY, DAY + 1, DAY + 40].flatMap((day) => [`${day} day`, `${day} summary`]).sort()
  )
  assert.ok(
    headers.every((header) => header.device === IMPORT_ID),
    "the import's ID, never the phone's"
  )
  const dataSeries = new Set(headers.filter((header) => header.kind === "day").map((header) => header.series))
  assert.equal(dataSeries.size, 2, "each file in a series of its own, so a file read again never overlaps")

  const opened = await openDays(seed(), await stored.read(DAY, DAY + 40))
  assert.equal(opened.unreadable, 0)
  assert.equal(opened.points.length, 60)
  assert.deepEqual(
    opened.points.map((point) => point.at),
    [...points(DAY, 30), ...points(DAY + 1, 20), ...points(DAY + 40, 10)].map((text) => JSON.parse(text).timestamp)
  )
  assert.deepEqual(totalOf(reports), { held: 0, imported: 60 })
})

test("every block keeps to the overlap rule: points 1 to n, summaries to 2^31 - 1 in a series of their own", async () => {
  const stored = server()

  await run(await exportOf([[...points(DAY, 30), ...points(DAY + 1, 20)]]), targetOf(stored))

  const headers = stored.blocks.map(stored.headerOf)
  const data = headers.filter((header) => header.kind === "day")
  const summaries = headers.filter((header) => header.kind === "summary")
  assert.deepEqual(
    data.map(({ first, last }) => [first, last]),
    [
      [1, 30],
      [1, 20]
    ]
  )
  assert.ok(summaries.every(({ first, last }) => first === 1 && last === 2 ** 31 - 1))
  assert.equal(new Set(data.map((header) => header.series)).size, 1)
  assert.equal(new Set(summaries.map((header) => header.series)).size, 1)
  assert.notEqual(data[0].series, summaries[0].series, "a summary in the data series would overlap its day block")
})

test("a second run of the same export stores nothing and counts every point as held", async () => {
  const exported = await exportOf([points(DAY, 30)])
  const stored = server()
  await run(exported, targetOf(stored))
  const before = stored.blocks.length

  const reports = await run(exported, targetOf(stored))

  assert.equal(stored.blocks.length, before)
  assert.deepEqual(totalOf(reports), { held: 30, imported: 0 })
})

test("only the points at a second the server lacks are sent, so a phone's own points don't double", async () => {
  const stored = server()
  await run(await exportOf([points(DAY, 10, 120)]), targetOf(stored))

  const reports = await run(await exportOf([points(DAY, 20, 60)]), targetOf(stored))

  assert.deepEqual(totalOf(reports), { held: 10, imported: 10 })
  assert.equal((await openDays(seed(), await stored.read(DAY, DAY))).points.length, 20)
})

test("a 429 waits for its Retry-After and sends the same batch again", async () => {
  const stored = server()
  const waits: number[] = []
  let refused = false
  const upload = async (blocks: string[]) => {
    if (!refused) {
      refused = true
      throw new RequestError("POST /api/imports/batches", { status: 429, retryAfterSeconds: 7 })
    }
    return stored.upload(blocks)
  }

  await run(await exportOf([points(DAY, 5)]), targetOf(stored, { upload, wait: async (s) => void waits.push(s) }))

  assert.deepEqual(waits, [7])
  assert.equal(stored.blocks.length, 2)
})

test("a block the server refuses stops the import before the next file, naming why", async () => {
  const stored = server()
  let uploads = 0
  const upload = async (blocks: string[]): Promise<UploadResult[]> => {
    uploads++
    return blocks.map(() => "over_quota")
  }

  await assert.rejects(
    run(await exportOf([points(DAY, 5), points(DAY + 1, 5)]), targetOf(stored, { upload })),
    (error) => error instanceof ImportStopped && error.result === "over_quota"
  )
  assert.equal(uploads, 1)
})

test("a stored block that doesn't open stops the import, since its points could be sent twice", async () => {
  const stored = server()
  await run(await exportOf([points(DAY, 5)]), targetOf(stored))
  const block = fromBase64(stored.blocks[0])
  block[block.length - 1] ^= 1
  stored.blocks[0] = Buffer.from(block).toString("base64")

  await assert.rejects(
    run(await exportOf([points(DAY, 10)]), targetOf(stored)),
    (error) => error instanceof ImportStopped && error.result === "unreadable"
  )
})

test("an import that lost its connection and page goes on with the same file, each point stored once", async () => {
  const exported = await exportOf([points(DAY, 5), points(DAY + 1, 5), points(DAY + 2, 5)])
  const stored = server()
  // The server stores the second file's batch, but its answer never arrives.
  const upload = async (blocks: string[]) => {
    const answer = await stored.upload(blocks)
    if (stored.headerOf(blocks[0]).day === DAY + 1) throw new TypeError("Failed to fetch")
    return answer
  }
  await assert.rejects(run(exported, targetOf(stored, { upload })), TypeError)

  const again = await run(exported, targetOf(stored, { device: "BBBBBBBBBBBBBBBBBBBBBB==" }))

  assert.deepEqual(totalOf(again), { held: 10, imported: 5 })
  const opened = await openDays(seed(), await stored.read(DAY, DAY + 2))
  assert.equal(opened.points.length, 15)
  assert.equal(new Set(opened.points.map((point) => point.at)).size, 15)
})

test("the test run finds a damaged file, before anything is sent", async () => {
  const { file, entries } = await exportOf([points(DAY, 5)])
  const damaged = [{ ...entries[0], checksum: 0 }]

  await assert.rejects(
    survey(file, damaged, NOW, new AbortController().signal, () => {}),
    /damaged/
  )
})

test("a batch holds at most 100 blocks, the most an upload takes", async () => {
  const stored = server()
  const days = Array.from({ length: 60 }, (_, i) => points(DAY + i, 3)).flat()

  await run(await exportOf([days]), targetOf(stored))

  assert.deepEqual(
    stored.batches.map((batch) => batch.length),
    [100, 20]
  )
})

test("Pause waits for the batch on its way, and Continue counts what it stored as held", async () => {
  const exported = await exportOf([points(DAY, 5), points(DAY + 1, 5), points(DAY + 2, 5)])
  const stored = server()
  const stop = new AbortController()
  const tallies: Tallies = new Map()
  const pausing = targetOf(stored, {
    upload: async (blocks) => {
      if (stored.headerOf(blocks[0]).day === DAY + 1) stop.abort()
      return stored.upload(blocks)
    }
  })

  await assert.rejects(run(exported, pausing, { signal: stop.signal, reports: tallies }))
  assert.equal(stored.batches.length, 2, "the batch on its way is stored, the next file isn't sent")
  assert.deepEqual(tallies.get(1)?.get("2023-12"), { held: 0, imported: 5 })

  await run(exported, targetOf(stored), { from: 1, reports: tallies })

  assert.deepEqual(tallies.get(1)?.get("2023-12"), { held: 5, imported: 0 })
  assert.deepEqual(totalOf(tallies), { held: 5, imported: 10 }, "each point counted once")
  assert.equal((await openDays(seed(), await stored.read(DAY, DAY + 2))).points.length, 15)
})

test("a batch whose answer was lost counts as imported once the import went on, not as there before", async () => {
  const exported = await exportOf([points(DAY, 10)])
  const stored = server()
  await run(await exportOf([points(DAY, 4)]), targetOf(stored))
  const cut = targetOf(stored, {
    upload: async (blocks) => {
      await stored.upload(blocks)
      throw new Error("The connection dropped")
    }
  })
  const before: Tallies = new Map()

  await assert.rejects(run(exported, cut, { reports: before }))
  const again = await run(exported, targetOf(stored))

  const counted = new Map([[0, afterPause(before.get(0), again.get(0)!)]])
  assert.deepEqual(totalOf(counted), { held: 4, imported: 6 })
})

test("the test run counts per month what the import then reports, one point a second", async () => {
  const exported = await exportOf([[...points(DAY, 5), line(DAY * 86_400), "broken"], points(DAY + 40, 3)])

  const counted = await survey(exported.file, exported.entries, NOW, new AbortController().signal, () => {})
  const reports = await run(exported, targetOf(server()))

  assert.equal(counted.skipped, 1)
  assert.equal(counted.repeated, 1)
  assert.equal(counted.days, 2)
  assert.ok(monthRows(counted.months, reports).every((row) => row.onServer === row.inFile))
})

test("the test run counts days by the browser's time zone, in which the history will show the points", async (t) => {
  const zone = process.env.TZ
  t.after(() => (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)))
  process.env.TZ = "Asia/Tokyo"
  const exported = await exportOf([[line(DAY * 86_400 + 14 * 3600), line(DAY * 86_400 + 16 * 3600)]])

  const counted = await survey(exported.file, exported.entries, NOW, new AbortController().signal, () => {})

  assert.equal(counted.days, 2)
})
