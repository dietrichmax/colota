/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { StoredDay } from "../api/history.ts"
import { fromBase64 } from "./bytes.ts"
import { blockKeyOf } from "./keys.ts"
import { dateReader, openBlock, type Point } from "./points.ts"
import { type DateRange, dayNumber } from "./range.ts"

export type LocalDay = { points: Point[]; unreadable: number }

const settled = <T>(work: Promise<T>) =>
  work.then(
    (value) => value,
    () => null
  )

/**
 * The points of local dates (YYYY-MM-DD), each date in the point's own zone. A zone is at most 14 hours from UTC, so
 * they all lie in the UTC days from the one before to the one after. A block that can't be opened is counted, so the
 * page doesn't call the days empty.
 */
export async function pointsOf(
  recoveryKey: Uint8Array,
  { from, to }: DateRange,
  read: (from: number, to: number) => Promise<StoredDay[]>,
  signal?: AbortSignal
): Promise<LocalDay> {
  const days = await read(dayNumber(from) - 1, dayNumber(to) + 1)
  const opened = await openDays(recoveryKey, days, signal)
  const localDate = dateReader()
  const points = opened.points.filter((point) => {
    const date = localDate(point)
    return date >= from && date <= to
  })
  return { points, unreadable: opened.unreadable }
}

/** The points of stored days in time order, how many of their blocks couldn't be opened, and the UTC day of each. */
export async function openDays(
  recoveryKey: Uint8Array,
  days: StoredDay[],
  signal?: AbortSignal
): Promise<LocalDay & { unreadableDays: number[] }> {
  // Opening blocks is the slow part; a range left meanwhile shouldn't hold the next one up.
  signal?.throwIfAborted()
  const blockKey = await blockKeyOf(recoveryKey)
  const blocks = days.flatMap(({ day, inventory }) => inventory.flatMap(({ block }) => (block ? [{ day, block }] : [])))
  const results = await Promise.all(blocks.map(({ block }) => settled(openBlock(blockKey, fromBase64(block)))))
  const points = results.flatMap((found) => found ?? []).sort((a, b) => a.at - b.at)
  const unreadableDays = blocks.filter((_, i) => !results[i]).map(({ day }) => day)
  return { points, unreadable: unreadableDays.length, unreadableDays }
}
