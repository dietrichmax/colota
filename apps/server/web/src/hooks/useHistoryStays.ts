/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useRef, useState } from "react"
import { readAccount } from "../api/account.ts"
import { readDays, readList } from "../api/history.ts"
import { blockKeyOf } from "../history/keys.ts"
import { STEP_DAYS, type StepProgress } from "../history/readHistory.ts"
import { readOpenTrash } from "../history/trash.ts"
import { TRIP_EDIT_LIST } from "../history/tripEditing.ts"
import type { HistoryStay } from "../places/visits.ts"
import { historyState, NOTHING_READ, readWholeHistory, type WholeHistory } from "../places/wholeHistory.ts"
import { openList } from "../utils/sealedList.ts"
import { wait } from "../utils/wait.ts"

export type HistoryStays =
  | { kind: "idle" }
  | { kind: "reading"; progress: StepProgress | null }
  | { kind: "read"; stays: HistoryStay[]; points: number; unreadable: number; editsFailed: boolean }
  | { kind: "failed" }

async function readState(recoveryKey: Uint8Array, signal: AbortSignal) {
  const [account, trash, stored] = await Promise.all([
    readAccount(),
    readOpenTrash(recoveryKey),
    readList(TRIP_EDIT_LIST)
  ])
  const list = await openList(await blockKeyOf(recoveryKey), TRIP_EDIT_LIST, stored.sealed)
  const { firstDay, lastDay } = account ?? {}
  const days =
    firstDay == null || lastDay == null
      ? []
      : await readDays(firstDay, lastDay, signal, { summary: true, blocks: false })
  return historyState(days, trash, list?.edits ?? null)
}

async function readStays(
  recoveryKey: Uint8Array,
  old: WholeHistory,
  onProgress: (progress: StepProgress) => void,
  signal: AbortSignal
) {
  const state = await readState(recoveryKey, signal)
  // A summary holds the points the trip rule needs, in a fraction of the bytes.
  const read = (from: number, to: number, signal: AbortSignal) => readDays(from, to, signal, { summary: true })
  return readWholeHistory(recoveryKey, old, state, { read, wait }, onProgress, signal)
}

/**
 * The stays of the whole history and its points, which the Places pages and Storage share. Each time `shown` turns to
 * one of them it reads what changed since; the last figures stay up meanwhile unless that takes more than one step. A
 * read goes on after the page is left, and losing the key drops everything.
 */
export function useHistoryStays(recoveryKey: Uint8Array | null, shown: "places" | "storage" | null) {
  const [stays, setStays] = useState<HistoryStays>({ kind: "idle" })
  const kept = useRef<WholeHistory | null>(null)
  const running = useRef<AbortController | null>(null)

  const update = useCallback(() => {
    if (!recoveryKey || running.current) return
    const reading = new AbortController()
    const { signal } = reading
    running.current = reading
    setStays((now) => (now.kind === "read" ? now : { kind: "reading", progress: null }))
    const onProgress = (progress: StepProgress) => {
      if (!signal.aborted && (!kept.current || progress.total > STEP_DAYS)) setStays({ kind: "reading", progress })
    }
    readStays(recoveryKey, kept.current ?? NOTHING_READ, onProgress, signal).then(
      (history) => {
        if (signal.aborted) return
        running.current = null
        kept.current = history
        const { stays, unreadable, state } = history
        const points = [...history.points.values()].reduce((sum, count) => sum + count, 0)
        setStays({ kind: "read", stays, points, unreadable: unreadable.length, editsFailed: state.edits === null })
      },
      () => {
        if (signal.aborted) return
        running.current = null
        setStays({ kind: "failed" })
      }
    )
  }, [recoveryKey])

  useEffect(
    () => () => {
      running.current?.abort()
      running.current = null
      kept.current = null
      setStays({ kind: "idle" })
    },
    [recoveryKey]
  )

  useEffect(() => {
    if (shown) update()
  }, [shown, update])

  return { stays, retry: update }
}
