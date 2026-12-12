/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { EXPORT_FORMATS, exportRow } from "./exportFile.ts"
import type { ExportFormat } from "./exportText.ts"
import { pointWriter } from "./pointExport.ts"
import { type HistorySources, readHistory, type StepProgress } from "./readHistory.ts"
import type { Trashed } from "./trash.ts"

export type ExportProgress = StepProgress & { points: number }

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
  range: { firstDay: number; lastDay: number; trash: Trashed[] },
  sources: HistorySources,
  onProgress: (progress: ExportProgress) => void,
  signal: AbortSignal,
  now = new Date()
): Promise<{ file: Blob; name: string; points: number; unreadable: number }> {
  const writer = pointWriter(format, now.getTime())
  const parts: BlobPart[] = [writer.header]
  let points = 0
  const { unreadable } = await readHistory(
    recoveryKey,
    range,
    sources,
    (kept) => {
      // A Blob per step lets the browser keep the text out of the tab's memory.
      parts.push(new Blob([writer.rows(kept.map(exportRow))]))
      points += kept.length
    },
    (progress) => onProgress({ ...progress, points }),
    signal
  )
  parts.push(writer.footer())
  const { type } = EXPORT_FORMATS.find((entry) => entry.format === format)!
  return { file: new Blob(parts, { type }), name: exportName(format, now), points, unreadable }
}
