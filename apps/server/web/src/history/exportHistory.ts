/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { RequestError, type StoredDay } from "../api.ts"
import { openDays } from "./day.ts"
import { EXPORT_FORMATS, exportRow } from "./exportFile.ts"
import type { ExportFormat } from "./exportText.ts"
import { pointWriter } from "./pointExport.ts"
import { type Trashed, withoutTrash } from "./trash.ts"

/** UTC days read and written at a time, so the whole history is never in memory at once. */
export const STEP_DAYS = 31
/** The wait when a 429 names none. */
const LIMIT_SECONDS = 60

export type ExportProgress = { done: number; total: number; waitSeconds: number | null }

type Sources = {
  read: (from: number, to: number, signal: AbortSignal) => Promise<StoredDay[]>
  wait: (seconds: number, signal: AbortSignal) => Promise<void>
}

const pad = (n: number) => String(n).padStart(2, "0")

/** The app's export name, `colota_export_{date}_{time}` in local time. */
export const exportName = (format: ExportFormat, now: Date) =>
  `colota_export_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}` +
  EXPORT_FORMATS.find((entry) => entry.format === format)!.extension

/**
 * Every point from `firstDay` to `lastDay` (UTC days) outside the trash as one file, read and written a step at a time.
 * A rate limit waits and reads the step again; a block that can't be opened is counted, not fatal.
 */
export async function exportHistory(
  format: ExportFormat,
  recoveryKey: Uint8Array,
  { firstDay, lastDay, trash }: { firstDay: number; lastDay: number; trash: Trashed[] },
  { read, wait }: Sources,
  onProgress: (progress: ExportProgress) => void,
  signal: AbortSignal,
  now = new Date()
): Promise<{ file: Blob; name: string; points: number; unreadable: number }> {
  const writer = pointWriter(format, now.getTime())
  const parts: BlobPart[] = [writer.header]
  const total = lastDay - firstDay + 1
  let points = 0
  let unreadable = 0
  for (let from = firstDay; from <= lastDay; from += STEP_DAYS) {
    const to = Math.min(from + STEP_DAYS - 1, lastDay)
    onProgress({ done: from - firstDay, total, waitSeconds: null })
    const days = await readStep(from, to)
    const opened = await openDays(recoveryKey, days, signal)
    signal.throwIfAborted()
    const kept = withoutTrash(opened.points, trash)
    // A Blob per step lets the browser keep the text out of the tab's memory.
    parts.push(new Blob([writer.rows(kept.map(exportRow))]))
    points += kept.length
    unreadable += opened.unreadable
  }
  parts.push(writer.footer())
  onProgress({ done: total, total, waitSeconds: null })
  const { type } = EXPORT_FORMATS.find((entry) => entry.format === format)!
  return { file: new Blob(parts, { type }), name: exportName(format, now), points, unreadable }

  async function readStep(from: number, to: number): Promise<StoredDay[]> {
    for (;;) {
      try {
        return await read(from, to, signal)
      } catch (error) {
        if (!(error instanceof RequestError) || error.status !== 429) throw error
        const seconds = error.retryAfterSeconds ?? LIMIT_SECONDS
        onProgress({ done: from - firstDay, total, waitSeconds: seconds })
        await wait(seconds, signal)
      }
    }
  }
}
