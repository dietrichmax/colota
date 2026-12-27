/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { StepProgress } from "../../../history/readHistory.ts"

/** The Points row while the whole history is read: the share read so far and the server's wait. */
export function pointCountingText(progress: StepProgress | null): string {
  if (!progress?.total) return "Counting…"
  const counting = `Counting… ${Math.floor((progress.done / progress.total) * 100)}%`
  return progress.waitSeconds ? `${counting}, waiting ${progress.waitSeconds} s` : counting
}

export const unreadablePointsText = (count: number) =>
  `${count === 1 ? "1 part" : `${count.toLocaleString()} parts`} of your history couldn't be opened, so points are missing from the count.`

export const pointsText = (points: number) => (points === 1 ? "1 point" : `${points.toLocaleString()} points`)
