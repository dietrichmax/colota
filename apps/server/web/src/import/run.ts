/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { StoredDay, UploadResult } from "../api/history.ts"
import { toBase64 } from "../history/bytes.ts"
import { openDays } from "../history/day.ts"
import { blockKeyOf } from "../history/keys.ts"
import { encodePoints, pack, sealBlock } from "../history/seal.ts"
import { viewerDate } from "../utils/dates.ts"
import { retryOnLimit } from "../utils/wait.ts"
import { readPoints } from "./dawarich.ts"
import { byDay, type DayPoints, dayColumns, summaryColumns, withoutHeld } from "./days.ts"
import type { ZipEntry } from "./zip.ts"

/** Per month (YYYY-MM, UTC) of one file: points the server held already and points this import stored. */
export type Tally = { held: number; imported: number }

export type Survey = {
  /** Points per month (YYYY-MM, UTC), one per second. */
  months: Map<string, number>
  /** Dates with points, in this browser's time zone, which the import gives them. */
  days: number
  first: number | null
  last: number | null
  skipped: number
  repeated: number
}

/** An upload result that stops the import, or `unreadable` when a stored block doesn't open, so held points can't be told. */
export class ImportStopped extends Error {
  readonly result: UploadResult | "unreadable"

  constructor(result: UploadResult | "unreadable") {
    super(`The import stopped: ${result}`)
    this.result = result
  }
}

const MAX_BATCH_BLOCKS = 100
// Base64 of the blocks, under the server's 4 MiB body with room for the rest of the JSON.
const MAX_BATCH_CHARS = 4_000_000
const LAST_UPLOAD = 2 ** 31 - 1

const monthOfDay = ({ day }: DayPoints) => new Date(day * 86_400_000).toISOString().slice(0, 7)

const tallyOf = (months: Map<string, Tally>, month: string) => {
  let tally = months.get(month)
  if (!tally) months.set(month, (tally = { held: 0, imported: 0 }))
  return tally
}

/** Counts what the export holds, one file at a time, so a test run needs no more memory than its largest month. */
export async function survey(
  file: Blob,
  entries: ZipEntry[],
  nowSeconds: number,
  signal: AbortSignal,
  onProgress: (done: number) => void
): Promise<Survey> {
  const result: Survey = { months: new Map(), days: 0, first: null, last: null, skipped: 0, repeated: 0 }
  const days = new Set<string>()
  for (const [i, entry] of entries.entries()) {
    onProgress(i)
    const read = await readPoints(file, entry, nowSeconds, signal)
    const grouped = byDay(read.points)
    result.skipped += read.skipped
    result.repeated += grouped.repeated
    for (const day of grouped.days) {
      const { points } = day
      const month = monthOfDay(day)
      result.months.set(month, (result.months.get(month) ?? 0) + points.length)
      // A UTC day lies on at most two dates of a zone.
      for (const { at } of [points[0], points.at(-1)!]) days.add(viewerDate(new Date(at * 1000)))
      result.first = Math.min(result.first ?? points[0].at, points[0].at)
      result.last = Math.max(result.last ?? points.at(-1)!.at, points.at(-1)!.at)
    }
  }
  onProgress(entries.length)
  return { ...result, days: days.size }
}

export type ImportTarget = {
  seed: Uint8Array
  account: string
  device: string
  zone: string
  read: (from: number, to: number, signal: AbortSignal) => Promise<StoredDay[]>
  upload: (blocks: string[]) => Promise<UploadResult[]>
  wait: (seconds: number, signal: AbortSignal) => Promise<void>
}

type Sent = { block: string; month: string; points: number }

/**
 * Seals each file's days as one `day` block and one summary, in series of their own, and uploads them, leaving out
 * points at a second the server already holds. Starts at `from`, an entry index, so a paused import goes on there;
 * each file reports its own tally, so a file read again after a pause counts what it stored before as held. An abort
 * stops after the batch on its way, whose answer is waited for.
 */
export async function runImport(
  file: Blob,
  entries: ZipEntry[],
  from: number,
  target: ImportTarget,
  signal: AbortSignal,
  onProgress: (entry: number, tally: Map<string, Tally>) => void,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<void> {
  const blockKey = await blockKeyOf(target.seed)
  const limited = (seconds: number) => target.wait(seconds, signal)
  let months = new Map<string, Tally>()
  let current = from
  // A copy, since the tallies go on changing after a report.
  const report = () => onProgress(current, new Map([...months].map(([month, tally]) => [month, { ...tally }])))
  for (; current < entries.length; current++) {
    months = new Map()
    report()
    const all = byDay((await readPoints(file, entries[current], nowSeconds, signal)).points).days
    if (!all.length) continue
    const held = await heldSeconds(all[0].day, all.at(-1)!.day)
    const days = all.map((day) => withoutHeld(day, held))
    // Counted before anything is sent, so that what a pause cuts off still knows what the server had already.
    for (const [i, day] of days.entries()) {
      tallyOf(months, monthOfDay(day)).held += all[i].points.length - day.points.length
    }
    report()
    const series = toBase64(crypto.getRandomValues(new Uint8Array(16)))
    const summarySeries = toBase64(crypto.getRandomValues(new Uint8Array(16)))
    let batch: Sent[] = []
    for (const day of days) {
      if (!day.points.length) continue
      const month = monthOfDay(day)
      const pair = [
        { block: await seal(day, series, false), month, points: day.points.length },
        { block: await seal(day, summarySeries, true), month, points: 0 }
      ]
      if (!fits(batch, pair)) {
        await send(batch)
        batch = []
      }
      batch.push(...pair)
    }
    await send(batch)
  }
  onProgress(entries.length, new Map())

  // A day at a time, so the server's points of a whole file aren't in memory at once.
  async function heldSeconds(first: number, last: number): Promise<Set<number>> {
    const held = new Set<number>()
    for (const day of await retryOnLimit(() => target.read(first, last, signal), limited)) {
      const { points, unreadable } = await openDays(target.seed, [day], signal)
      if (unreadable) throw new ImportStopped("unreadable")
      for (const point of points) held.add(point.at)
    }
    return held
  }

  async function seal(day: DayPoints, series: string, summary: boolean): Promise<string> {
    const columns = summary ? summaryColumns(day, target.zone) : dayColumns(day, target.zone)
    const header = {
      account: target.account,
      device: target.device,
      series,
      day: day.day,
      first: 1,
      last: summary ? LAST_UPLOAD : day.points.length,
      kind: summary ? ("summary" as const) : ("day" as const),
      replaces: [],
      sealed: Math.floor(Date.now() / 1000)
    }
    return toBase64(await sealBlock(blockKey, header, await pack(encodePoints(columns, summary))))
  }

  async function send(batch: Sent[]) {
    if (batch.length) {
      const results = await retryOnLimit(() => target.upload(batch.map((sent) => sent.block)), limited)
      for (const [i, result] of results.entries()) {
        if (result !== "stored" && result !== "already_stored") throw new ImportStopped(result)
        tallyOf(months, batch[i].month).imported += batch[i].points
      }
      report()
    }
    signal.throwIfAborted()
  }
}

function fits(batch: Sent[], more: Sent[]): boolean {
  const chars = [...batch, ...more].reduce((sum, sent) => sum + sent.block.length, 0)
  return batch.length + more.length <= MAX_BATCH_BLOCKS && chars <= MAX_BATCH_CHARS
}
