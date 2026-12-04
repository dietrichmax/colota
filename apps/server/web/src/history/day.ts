/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { StoredDay } from "../api.ts"
import { fromBase64 } from "./bytes.ts"
import { openKeyCopy } from "./keys.ts"
import { localDate, openBlock, type Point } from "./points.ts"

export type LocalDay = { points: Point[]; unreadable: number }

const settled = <T>(work: Promise<T>) =>
  work.then(
    (value) => value,
    () => null
  )

/**
 * The points of a local date (YYYY-MM-DD), each in its own zone. A zone is at most 14 hours from UTC, so they all lie
 * in the UTC days around it. A block that can't be opened is counted, so the page doesn't call the day empty.
 */
export async function pointsOf(
  recoveryKey: Uint8Array,
  date: string,
  read: (from: number, to: number) => Promise<StoredDay[]>
): Promise<LocalDay> {
  const day = Date.parse(`${date}T00:00:00Z`) / 86_400_000
  const days = await read(day - 1, day + 1)
  const copies = days.flatMap((stored) => stored.keyCopies)
  const opened = await Promise.all(copies.map((copy) => settled(openKeyCopy(recoveryKey, fromBase64(copy)))))
  const keys = new Map(opened.flatMap((copy) => (copy ? [[copy.id, copy.key] as const] : [])))
  const blocks = days.flatMap((stored) => stored.inventory.flatMap((entry) => (entry.block ? [entry.block] : [])))
  const results = await Promise.all(blocks.map((block) => settled(openBlock(keys, fromBase64(block)))))
  const points = results
    .flatMap((found) => found ?? [])
    .filter((point) => localDate(point) === date)
    .sort((a, b) => a.at - b.at)
  return { points, unreadable: results.filter((found) => !found).length }
}
