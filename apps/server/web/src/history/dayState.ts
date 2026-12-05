/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type Account, type Problem, RequestError, SignedOut } from "../api.ts"
import type { LocalDay } from "./day.ts"

export type DayState =
  | { kind: "loading" }
  | { kind: "points"; day: LocalDay }
  | { kind: "empty"; unreadable: number; earlier: string | null; later: string | null }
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

type Sources = { points: () => Promise<LocalDay>; account: () => Promise<Account | null> }

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000
const dateOf = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10)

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

/** Reads a day, and the account only for a day without points. Rejects only with `SignedOut`. */
export async function loadDay(date: string, today: string, sources: Sources): Promise<DayState> {
  try {
    const day = await sources.points()
    if (day.points.length) return { kind: "points", day }
    const account = await sources.account()
    if (account?.firstDay == null || account.lastDay == null) return { kind: "none" }
    return {
      kind: "empty",
      unreadable: day.unreadable,
      ...nearestDates(date, today, account.firstDay, account.lastDay)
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
