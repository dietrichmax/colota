/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react"
import { type Account, readAccount, readDays, SignedOut } from "../api.ts"
import { longDate, today } from "../components/dates.ts"
import { DayPicker } from "../components/DayPicker.tsx"
import { DayStatus } from "../components/DayStatus.tsx"
import { DaySummary } from "../components/DaySummary.tsx"
import { DayTabs, type DayView } from "../components/DayTabs.tsx"
import { ErrorBoundary } from "../components/ErrorBoundary.tsx"
import { ErrorMessage } from "../components/ErrorMessage.tsx"
import { pointsOf } from "../history/day.ts"
import { type DayState, loadDay } from "../history/dayState.ts"
import { indexAt, startTime, timelineOf } from "../history/timeline.ts"
import "./DayPage.css"

const DayMap = lazy(() => import("../components/DayMap.tsx").then(({ DayMap }) => ({ default: DayMap })))

/** The open day and the start time of the selected entry, which outlive a lock; they hold no point. */
export type DayPlace = { date: string; selected: number | null }

type Props = {
  recoveryKey: Uint8Array
  version: string
  place: DayPlace
  onPlace: (place: DayPlace) => void
  onAddPhone: () => void
  onSignedOut: () => void
}

export function DayPage({ recoveryKey, version, place, onPlace, onAddPhone, onSignedOut }: Props) {
  const { date, selected } = place
  const [state, setState] = useState<DayState>({ kind: "loading" })
  const [attempt, setAttempt] = useState(0)
  const [view, setView] = useState<DayView>("map")
  // Read once, and again on Try again, so stepping through empty days costs one read each.
  const account = useRef<Promise<Account | null> | null>(null)
  const focusPicked = useRef(false)

  useEffect(() => {
    const loading = new AbortController()
    const { signal } = loading
    setState({ kind: "loading" })
    loadDay(date, today(), {
      points: () => pointsOf(recoveryKey, date, (from, to) => readDays(from, to, signal)),
      account: () => (account.current ??= readAccount())
    }).then(
      (found) => !signal.aborted && setState(found),
      (error) => !signal.aborted && error instanceof SignedOut && onSignedOut()
    )
    return () => loading.abort()
  }, [recoveryKey, date, attempt, onSignedOut])

  useEffect(() => {
    if (view !== "map" || !focusPicked.current) return
    focusPicked.current = false
    document.getElementById("selected-entry")?.focus()
  }, [view])

  const day = state.kind === "points" ? state.day : null
  const timeline = useMemo(() => timelineOf(day?.points ?? []), [day])
  const shown = indexAt(timeline.entries, selected)
  const unreadable = day?.unreadable ?? (state.kind === "empty" ? state.unreadable : 0)
  const listed = day !== null || state.kind === "loading"

  const pick = (date: string) => onPlace({ date, selected: null })
  const select = (entry: number | null) =>
    onPlace({ date, selected: entry === null ? null : startTime(timeline.entries[entry]) })
  function selectInList(entry: number | null) {
    select(entry)
    if (entry === null) return
    // Under 700px the list hides the map; the move tells a screen reader where the entry went.
    focusPicked.current = view === "trips"
    setView("map")
  }
  function retry() {
    account.current = null
    setAttempt((n) => n + 1)
  }

  return (
    <>
      <div className="day-header">
        <h1>History</h1>
        <DayPicker date={date} onChange={pick} />
      </div>
      <p className="visually-hidden" role="status">
        {state.kind === "loading" ? `Loading ${longDate(date)}` : ""}
      </p>
      {unreadable > 0 && (
        <ErrorMessage>
          {unreadable === 1 ? "1 part" : `${unreadable} parts`} of your history around this day couldn't be opened, so
          some points may be missing.
        </ErrorMessage>
      )}
      {listed && <DayTabs view={view} onChange={setView} />}
      <div className="day" data-view={listed ? view : "map"}>
        <div className="day-stage" id="day-view-map">
          <ErrorBoundary
            fallback={
              <div className="day-map day-map-failed" role="alert">
                The map couldn't load. Reload the page to try again.
              </div>
            }
          >
            <Suspense fallback={<div className="day-map" />}>
              <DayMap timeline={timeline} selected={shown} onSelect={select} />
            </Suspense>
          </ErrorBoundary>
          {state.kind !== "points" && (
            <DayStatus
              key={state.kind === "failed" ? state.at : state.kind}
              state={state}
              date={date}
              version={version}
              onPick={pick}
              onRetry={retry}
              onAddPhone={onAddPhone}
            />
          )}
        </div>
        {listed && (
          <DaySummary
            id="day-view-trips"
            title={longDate(date)}
            timeline={day && timeline}
            selected={shown}
            onSelect={selectInList}
          />
        )}
      </div>
    </>
  )
}
