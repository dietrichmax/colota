/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { type Account, readAccount } from "../api/account.ts"
import { readDays } from "../api/history.ts"
import { pointsOf } from "../history/day.ts"
import { type DayState, loadDay } from "../history/dayState.ts"
import { countOf } from "../history/points.ts"
import { type DateRange, unitOf } from "../history/range.ts"
import { readOpenTrash, type TrashEntry, withoutTrash } from "../history/trash.ts"
import { today } from "../utils/dates.ts"
import { readOnce } from "../utils/readOnce.ts"

const LOADING: DayState = { kind: "loading" }

/**
 * The points of a range without what the trash hides, as `loadDay` reads them; `range` must keep its identity while its
 * dates do. `retry` reads the account and the trash again too, and `unreadable` counts the blocks that didn't open.
 * `hide` takes away what an entry just moved to the trash and `show` brings it back, without loading the range again.
 */
export function useDay(recoveryKey: Uint8Array, range: DateRange) {
  // Kept with the range it belongs to, so a new range never shows the last one's points for a render.
  const [loaded, setLoaded] = useState<{ range: DateRange; state: DayState } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [hidden, setHidden] = useState<TrashEntry[]>([])
  // Read once, and again after a failed read or on Try again, so stepping through empty days costs one read each.
  const account = useRef<Promise<Account | null> | null>(null)
  // The trash changes only through `hide` and `show`, which drop it here, or from Settings, which remounts the page.
  const trash = useRef<Promise<TrashEntry[]> | null>(null)

  useEffect(() => {
    const loading = new AbortController()
    const { signal } = loading
    setLoaded(null)
    setHidden([])
    loadDay(range, today(), {
      points: async () => {
        const [day, trashed] = await Promise.all([
          pointsOf(
            recoveryKey,
            range,
            (from, to) => readDays(from, to, signal, { summary: unitOf(range) === "year" }),
            signal
          ),
          readOnce(trash, () => readOpenTrash(recoveryKey))
        ])
        const points = withoutTrash(day.points, trashed)
        return { ...day, points, trashed: countOf(day.points) - countOf(points) }
      },
      account: () => readOnce(account, readAccount)
    }).then((state) => !signal.aborted && setLoaded({ range, state }))
    return () => loading.abort()
  }, [recoveryKey, range, attempt])

  const retry = useCallback(() => {
    account.current = null
    trash.current = null
    setAttempt((n) => n + 1)
  }, [])

  const read = loaded?.range === range ? loaded.state : LOADING
  const state = useMemo(
    () =>
      read.kind === "points" && hidden.length
        ? { ...read, day: { ...read.day, points: withoutTrash(read.day.points, hidden) } }
        : read,
    [read, hidden]
  )

  function hide(entry: TrashEntry) {
    trash.current = null
    // An empty range offers other dates, which takes the account.
    if (state.kind !== "points" || !withoutTrash(state.day.points, [entry]).length) return retry()
    setHidden((entries) => [...entries, entry])
  }

  function show(id: string) {
    trash.current = null
    if (!hidden.some((entry) => entry.id === id)) return retry()
    setHidden((entries) => entries.filter((entry) => entry.id !== id))
  }

  const unreadable = state.kind === "points" ? state.day.unreadable : state.kind === "empty" ? state.unreadable : 0
  return { state, retry, hide, show, unreadable }
}
