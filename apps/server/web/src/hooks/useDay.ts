/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useRef, useState } from "react"
import { type Account, readAccount, readDays, readTrash, SignedOut, type TrashEntry } from "../api.ts"
import { pointsOf } from "../history/day.ts"
import { type DayState, loadDay } from "../history/dayState.ts"
import { countOf } from "../history/points.ts"
import { type DateRange, unitOf } from "../history/range.ts"
import { withoutTrash } from "../history/trash.ts"
import { today } from "../utils/dates.ts"
import { readOnce } from "../utils/readOnce.ts"

/**
 * The points of a range without what the trash hides, as `loadDay` reads them; `range` must keep its identity while its
 * dates do. `retry` reads the account and the trash again too, and `unreadable` counts the blocks that didn't open.
 */
export function useDay(recoveryKey: Uint8Array, range: DateRange, onSignedOut: () => void) {
  // Kept with the range it belongs to, so a new range never shows the last one's points for a render.
  const [loaded, setLoaded] = useState<{ range: DateRange; state: DayState } | null>(null)
  const [attempt, setAttempt] = useState(0)
  // Read once, and again after a failed read or on Try again, so stepping through empty days costs one read each.
  const account = useRef<Promise<Account | null> | null>(null)
  // The trash changes only from the day view, which reloads it then, or from Settings, which remounts the page.
  const trash = useRef<Promise<TrashEntry[]> | null>(null)

  useEffect(() => {
    const loading = new AbortController()
    const { signal } = loading
    setLoaded(null)
    loadDay(range, today(), {
      points: async () => {
        const [day, hidden] = await Promise.all([
          pointsOf(
            recoveryKey,
            range,
            (from, to) => readDays(from, to, signal, { summary: unitOf(range) === "year" }),
            signal
          ),
          readOnce(trash, readTrash)
        ])
        const points = withoutTrash(day.points, hidden)
        return { ...day, points, trashed: countOf(day.points) - countOf(points) }
      },
      account: () => readOnce(account, readAccount)
    }).then(
      (state) => !signal.aborted && setLoaded({ range, state }),
      (error) => !signal.aborted && error instanceof SignedOut && onSignedOut()
    )
    return () => loading.abort()
  }, [recoveryKey, range, attempt, onSignedOut])

  const retry = useCallback(() => {
    account.current = null
    trash.current = null
    setAttempt((n) => n + 1)
  }, [])

  const state: DayState = loaded?.range === range ? loaded.state : { kind: "loading" }
  const unreadable = state.kind === "points" ? state.day.unreadable : state.kind === "empty" ? state.unreadable : 0
  return { state, retry, unreadable }
}
