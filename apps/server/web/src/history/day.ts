/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { StoredDay } from "../api.ts"
import { fromBase64 } from "./bytes.ts"
import { openKeyCopy } from "./keys.ts"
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

/** Each copy once: a key serves its whole month, so pages repeat its copy, and opening one is the slow part. */
export const keyCopiesOf = (days: StoredDay[]) => [...new Set(days.flatMap((stored) => stored.keyCopies))]

/** The points of stored days in time order, and how many of their blocks couldn't be opened. */
export async function openDays(recoveryKey: Uint8Array, days: StoredDay[], signal?: AbortSignal): Promise<LocalDay> {
  // Opening keys and blocks is the slow part; a range left meanwhile shouldn't hold the next one up.
  signal?.throwIfAborted()
  const copies = keyCopiesOf(days)
  const opened = await Promise.all(copies.map((copy) => settled(openKeyCopy(recoveryKey, fromBase64(copy)))))
  signal?.throwIfAborted()
  const keys = new Map(opened.flatMap((copy) => (copy ? [[copy.id, copy.key] as const] : [])))
  const blocks = days.flatMap((stored) => stored.inventory.flatMap((entry) => (entry.block ? [entry.block] : [])))
  const results = await Promise.all(blocks.map((block) => settled(openBlock(keys, fromBase64(block)))))
  const points = results.flatMap((found) => found ?? []).sort((a, b) => a.at - b.at)
  return { points, unreadable: results.filter((found) => !found).length }
}
