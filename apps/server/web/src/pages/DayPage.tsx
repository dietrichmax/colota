/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { lazy, Suspense, useEffect, useMemo, useState } from "react"
import { readDays } from "../api.ts"
import { Button } from "../components/Button.tsx"
import { longDate, today } from "../components/dates.ts"
import { DayPicker } from "../components/DayPicker.tsx"
import { DaySummary } from "../components/DaySummary.tsx"
import { ErrorBoundary } from "../components/ErrorBoundary.tsx"
import { ErrorMessage } from "../components/ErrorMessage.tsx"
import { type LocalDay, pointsOf } from "../history/day.ts"
import { timelineOf } from "../history/timeline.ts"
import "./DayPage.css"

const DayMap = lazy(() => import("../components/DayMap.tsx").then(({ DayMap }) => ({ default: DayMap })))

export function DayPage({ recoveryKey }: { recoveryKey: Uint8Array }) {
  const [date, setDate] = useState(today)
  const [day, setDay] = useState<LocalDay | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [selected, setSelected] = useState<number | null>(null)

  useEffect(() => {
    const loading = new AbortController()
    setDay(null)
    setSelected(null)
    setFailed(false)
    pointsOf(recoveryKey, date, (from, to) => readDays(from, to, loading.signal)).then(
      (found) => !loading.signal.aborted && setDay(found),
      () => !loading.signal.aborted && setFailed(true)
    )
    return () => loading.abort()
  }, [recoveryKey, date, attempt])

  const timeline = useMemo(() => timelineOf(day?.points ?? []), [day])

  return (
    <>
      <div className="day-header">
        <h1>History</h1>
        <DayPicker date={date} onChange={setDate} />
      </div>
      {failed && (
        <ErrorMessage>
          Loading this day didn't work.{" "}
          <Button variant="outlined" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        </ErrorMessage>
      )}
      {day && day.unreadable > 0 && (
        <ErrorMessage>
          {day.unreadable === 1 ? "1 part" : `${day.unreadable} parts`} of your history around this day couldn't be
          opened, so some points may be missing.
        </ErrorMessage>
      )}
      <div className="day">
        <ErrorBoundary
          fallback={
            <div className="day-map day-map-failed" role="alert">
              The map couldn't load. Reload the page to try again.
            </div>
          }
        >
          <Suspense fallback={<div className="day-map" />}>
            <DayMap timeline={timeline} selected={selected} onSelect={setSelected} />
          </Suspense>
        </ErrorBoundary>
        {!failed && (
          <DaySummary title={longDate(date)} timeline={day && timeline} selected={selected} onSelect={setSelected} />
        )}
      </div>
    </>
  )
}
