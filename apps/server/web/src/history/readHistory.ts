/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { StoredDay } from "../api/history.ts"
import { retryOnLimit } from "../utils/wait.ts"
import { openDays } from "./day.ts"
import type { Point } from "./points.ts"
import { type Trashed, withoutTrash } from "./trash.ts"

/** UTC days read at a time, so the whole history is never in memory at once. */
export const STEP_DAYS = 31

export type StepProgress = { done: number; total: number; waitSeconds: number | null }

export type HistorySources = {
  read: (from: number, to: number, signal: AbortSignal) => Promise<StoredDay[]>
  wait: (seconds: number, signal: AbortSignal) => Promise<void>
}

/**
 * Hands the points from `firstDay` to `lastDay` (UTC days) outside the trash to `onPoints`, a step at a time in time
 * order. A rate limit waits and reads the step again; a block that can't be opened is counted, with its UTC day, not
 * fatal.
 */
export async function readHistory(
  recoveryKey: Uint8Array,
  { firstDay, lastDay, trash }: { firstDay: number; lastDay: number; trash: Trashed[] },
  { read, wait }: HistorySources,
  onPoints: (points: Point[]) => void,
  onProgress: (progress: StepProgress) => void,
  signal: AbortSignal
): Promise<{ unreadable: number; unreadableDays: number[] }> {
  const total = lastDay - firstDay + 1
  const unreadableDays: number[] = []
  for (let from = firstDay; from <= lastDay; from += STEP_DAYS) {
    const to = Math.min(from + STEP_DAYS - 1, lastDay)
    const done = from - firstDay
    onProgress({ done, total, waitSeconds: null })
    const days = await retryOnLimit(
      () => read(from, to, signal),
      async (seconds) => {
        onProgress({ done, total, waitSeconds: seconds })
        await wait(seconds, signal)
        onProgress({ done, total, waitSeconds: null })
      }
    )
    const opened = await openDays(recoveryKey, days, signal)
    signal.throwIfAborted()
    onPoints(withoutTrash(opened.points, trash))
    unreadableDays.push(...opened.unreadableDays)
  }
  onProgress({ done: total, total, waitSeconds: null })
  return { unreadable: unreadableDays.length, unreadableDays }
}
