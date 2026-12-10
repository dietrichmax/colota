/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { formatDate } from "../history/range.ts"
import type { Tally } from "./run.ts"

export type MonthCheck = "same" | "importing" | "waiting" | "differs"

export type MonthRow = { month: string; inFile: number; onServer: number; check: MonthCheck }

/** Each file's latest tally, by entry index: a file read again replaces what it reported before. */
export type Tallies = Map<number, Map<string, Tally>>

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
      const check = server === count ? "same" : finished ? "differs" : server > 0 ? "importing" : "waiting"
      return { month, inFile: count, onServer: server, check }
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

/** Seconds until `total` at the pace since `start`, or null while that pace says too little. */
export function secondsLeft(start: { at: number; done: number }, done: number, total: number, now: number) {
  const seconds = (now - start.at) / 1000
  const pace = (done - start.done) / seconds
  return seconds < 15 || pace <= 0 ? null : (total - done) / pace
}

export function timeLeftText(seconds: number): string {
  if (seconds < 60) return "Less than a minute left."
  if (seconds < 90 * 60) return `About ${Math.ceil(seconds / 60)} min left.`
  return `About ${Math.round(seconds / 3600)} h left.`
}

/** The month YYYY-MM as the browser names it, as "Nov 2026". */
export const monthName = (month: string) => formatDate(`${month}-01`, { month: "short", year: "numeric" })
