/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { readDays, type StoredDay } from "../api/history.ts"
import { openDays } from "./day.ts"
import type { Point } from "./points.ts"
import { readOpenTrash, type Trashed, withoutTrash } from "./trash.ts"

type LastPoint = { point: Point | null; unreadable: number }

/**
 * The newest point outside the trash among the stored days' blocks that carry this phone ID, or null when there is
 * none, and how many of those blocks couldn't be opened, since the newest point may sit in one of them.
 */
export async function lastPointOf(
  recoveryKey: Uint8Array,
  identity: string,
  days: StoredDay[],
  trash: Trashed[]
): Promise<LastPoint> {
  const own = days.map((day) => ({ ...day, inventory: day.inventory.filter((entry) => entry.device === identity) }))
  const { points, unreadable } = await openDays(recoveryKey, own)
  return { point: withoutTrash(points, trash).at(-1) ?? null, unreadable }
}

/** The phone's newest point, from the one UTC day the server lists as its newest. */
export async function readLastPoint(recoveryKey: Uint8Array, identity: string, lastDay: number): Promise<LastPoint> {
  const [days, trash] = await Promise.all([readDays(lastDay, lastDay), readOpenTrash(recoveryKey)])
  return lastPointOf(recoveryKey, identity, days, trash)
}
