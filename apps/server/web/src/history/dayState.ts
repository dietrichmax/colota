/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type Account, type Problem, RequestError, SignedOut } from "../api.ts"
import type { LocalDay } from "./day.ts"
import { type DateRange, dateOf, dayNumber } from "./range.ts"

export type DayState =
  | { kind: "loading" }
  | { kind: "points"; day: LocalDay }
  | { kind: "empty"; unreadable: number; trashed: number; earlier: string | null; later: string | null }
  | { kind: "none" }
  | {
      kind: "failed"
      /** Null when there was no response. */
      status: number | null
      retryAfterSeconds: number | null
      at: number
      request: string | null
      problem: Problem
      errorName: string | null
    }

/** `trashed` counts the points of the range that the trash hides. */
type Sources = { points: () => Promise<LocalDay & { trashed: number }>; account: () => Promise<Account | null> }

/**
 * Where to look from an empty date at or beyond the first or last UTC day with points. A UTC day's points can lie on
 * the local day before or after it, so a step never skips a day with points and lands at worst on one empty
 * neighbour, which then offers the next step. A gap between the two gets none. A day ahead of `today` becomes today.
 */
export function nearestDates(date: string, today: string, firstDay: number, lastDay: number) {
  const day = dayNumber(date)
  const earlier = day >= lastDay || day === firstDay ? dateOf(Math.min(lastDay + 1, day - 1)) : null
  const later = day <= firstDay || day === lastDay ? dateOf(Math.max(firstDay - 1, day + 1)) : null
  const laterOrToday = later && later > today ? today : later
  return { earlier, later: laterOrToday && laterOrToday > date ? laterOrToday : null }
}

/**
 * Reads a range of days, and the account only when it holds no points; an empty range offers the nearest dates before
 * and after it. Rejects only with `SignedOut`.
 */
export async function loadDay({ from, to }: DateRange, today: string, sources: Sources): Promise<DayState> {
  try {
    const day = await sources.points()
    if (day.points.length) return { kind: "points", day }
    const account = await sources.account()
    if (account?.firstDay == null || account.lastDay == null) return { kind: "none" }
    return {
      kind: "empty",
      unreadable: day.unreadable,
      trashed: day.trashed,
      earlier: nearestDates(from, today, account.firstDay, account.lastDay).earlier,
      later: nearestDates(to, today, account.firstDay, account.lastDay).later
    }
  } catch (error) {
    if (error instanceof SignedOut) throw error
    const failed = error instanceof RequestError ? error : null
    return {
      kind: "failed",
      // Anything else broke after the requests, which all succeeded.
      status: failed ? failed.status : 200,
      retryAfterSeconds: failed?.retryAfterSeconds ?? null,
      at: Date.now(),
      request: failed?.request ?? null,
      problem: failed?.problem ?? {},
      errorName: failed ? failed.errorName : error instanceof Error ? error.name : "Error"
    }
  }
}
