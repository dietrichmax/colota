/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ExportProgress } from "../../../history/exportHistory.ts"
import { secondsLeft, timeLeftText } from "../../../utils/timeLeft.ts"

export type Pace = { at: number; done: number }

/** The pace counts from the step where points begin, so empty years before them don't promise the end too early. */
export const paceFrom = (pace: Pace, progress: ExportProgress, now: number): Pace =>
  progress.points === 0 ? { at: now, done: progress.done } : pace

/** A running export's line: the server's wait, or the share of days done and, once the pace says enough, the time left. */
export function exportProgressText(progress: ExportProgress | null, pace: Pace, now: number): string {
  if (progress?.waitSeconds) return `The server limits how fast history is read. Going on in ${progress.waitSeconds} s.`
  const percent = progress ? Math.floor((progress.done / progress.total) * 100) : 0
  const left = progress && secondsLeft(pace, progress.done, progress.total, now)
  return `Exporting… ${percent}%. ${left == null ? "" : `${timeLeftText(left)} `}Keep this page open.`
}
