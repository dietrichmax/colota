/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useState } from "react"
import { readAccount, readDays, readTrash, SignedOut } from "../api.ts"
import { countOf } from "../history/points.ts"
import { type HistorySources, readHistory, type StepProgress } from "../history/readHistory.ts"
import type { Trashed } from "../history/trash.ts"
import { type HistoryStay, stayCollector } from "../places/visits.ts"
import { wait } from "../utils/wait.ts"

export type HistoryStays =
  | { kind: "idle" }
  | { kind: "reading"; progress: StepProgress | null }
  | { kind: "read"; stays: HistoryStay[]; points: number; unreadable: number }
  | { kind: "failed" }

/** One read of the whole history for the stays Places counts visits in and the points Storage counts. */
export async function readWholeHistory(
  recoveryKey: Uint8Array,
  range: { firstDay: number; lastDay: number; trash: Trashed[] },
  sources: HistorySources,
  onProgress: (progress: StepProgress) => void,
  signal: AbortSignal
) {
  const collector = stayCollector()
  let points = 0
  const { unreadable } = await readHistory(
    recoveryKey,
    range,
    sources,
    (step) => {
      points += countOf(step)
      collector.add(step)
    },
    onProgress,
    signal
  )
  return { stays: collector.done(), points, unreadable }
}

async function readStays(recoveryKey: Uint8Array, onProgress: (progress: StepProgress) => void, signal: AbortSignal) {
  const [account, trash] = await Promise.all([readAccount(), readTrash()])
  if (account?.firstDay == null || account.lastDay == null) return { stays: [], points: 0, unreadable: 0 }
  return readWholeHistory(
    recoveryKey,
    { firstDay: account.firstDay, lastDay: account.lastDay, trash },
    // A summary holds the points the trip rule needs, in a fraction of the bytes.
    { read: (from, to, signal) => readDays(from, to, signal, true), wait },
    onProgress,
    signal
  )
}

/**
 * The stays of the whole history, which Places counts visits in, and its points, which Storage counts. Read once a
 * Places page or Storage shows (`asked`) and kept while the history stays unlocked, so they share one read; a lock
 * drops them.
 */
export function useHistoryStays(recoveryKey: Uint8Array | null, asked: boolean, onSignedOut: () => void) {
  const [wanted, setWanted] = useState(false)

  useEffect(() => {
    if (asked && recoveryKey) setWanted(true)
  }, [asked, recoveryKey])
  const [attempt, setAttempt] = useState(0)
  const [stays, setStays] = useState<HistoryStays>({ kind: "idle" })

  useEffect(() => {
    if (!recoveryKey) {
      setWanted(false)
      setStays({ kind: "idle" })
      return
    }
    if (!wanted) return
    const reading = new AbortController()
    const { signal } = reading
    setStays({ kind: "reading", progress: null })
    readStays(recoveryKey, (progress) => !signal.aborted && setStays({ kind: "reading", progress }), signal).then(
      (read) => !signal.aborted && setStays({ kind: "read", ...read }),
      (error) => {
        if (signal.aborted) return
        if (error instanceof SignedOut) onSignedOut()
        else setStays({ kind: "failed" })
      }
    )
    return () => reading.abort()
  }, [recoveryKey, wanted, attempt, onSignedOut])

  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  return { stays, retry }
}
