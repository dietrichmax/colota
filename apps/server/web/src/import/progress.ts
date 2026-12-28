/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { formatDate } from "../history/range.ts"
import type { Tally } from "./run.ts"

/** `short` once the import ended without all of the month's points on the server. */
export type MonthRow = { month: string; inFile: number; onServer: number; short: boolean }

/** Each file's latest tally, by entry index. */
export type Tallies = Map<number, Map<string, Tally>>

/**
 * The tally of a file read again after a pause: only what the server had at the first reading counts as held, so what
 * the import stored since stays imported, also a batch whose answer was lost.
 */
export function afterPause(before: Map<string, Tally> | undefined, now: Map<string, Tally>): Map<string, Tally> {
  const merged = new Map(now)
  for (const [month, { held, imported }] of before ?? []) {
    const again = now.get(month) ?? { held: 0, imported: 0 }
    merged.set(month, { held, imported: Math.max(imported, again.held + again.imported - held) })
  }
  return merged
}

/** The export's months, newest first, with how many of their points Colota Server holds so far. */
export function monthRows(inFile: Map<string, number>, tallies: Tallies, finished: boolean): MonthRow[] {
  const onServer = new Map<string, number>()
  for (const months of tallies.values()) {
    for (const [month, { held, imported }] of months) onServer.set(month, (onServer.get(month) ?? 0) + held + imported)
  }
  return [...inFile]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, count]) => {
      const server = onServer.get(month) ?? 0
      return { month, inFile: count, onServer: server, short: finished && server < count }
    })
}

/** Points of all files that Colota Server held already and that this import stored. */
export function totalOf(tallies: Tallies): Tally {
  const total = { held: 0, imported: 0 }
  for (const months of tallies.values()) {
    for (const { held, imported } of months.values()) {
      total.held += held
      total.imported += imported
    }
  }
  return total
}

/** The month YYYY-MM as the browser names it, as "Nov 2026". */
export const monthName = (month: string) => formatDate(`${month}-01`, { month: "short", year: "numeric" })
