/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { lazy, Suspense, useEffect, useMemo, useState } from "react"
import { readDays } from "../api.ts"
import { Button } from "../components/Button.tsx"
import { DaySummary } from "../components/DaySummary.tsx"
import { ErrorBoundary } from "../components/ErrorBoundary.tsx"
import { ErrorMessage } from "../components/ErrorMessage.tsx"
import { ChevronLeftIcon, ChevronRightIcon } from "../components/icons.tsx"
import { type LocalDay, pointsOf } from "../history/day.ts"
import { timelineOf } from "../history/timeline.ts"
import "./DayPage.css"

const DayMap = lazy(() => import("../components/DayMap.tsx").then(({ DayMap }) => ({ default: DayMap })))

const today = () => new Date().toLocaleDateString("en-CA")

function shift(date: string, days: number): string {
  const day = new Date(`${date}T12:00:00Z`)
  day.setUTCDate(day.getUTCDate() + days)
  return day.toISOString().slice(0, 10)
}

const longDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC"
  })

type Props = { recoveryKey: Uint8Array; onLock: () => void; onBack: () => void }

export function DayPage({ recoveryKey, onLock, onBack }: Props) {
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
        <div className="day-picker">
          <Button variant="outlined" aria-label="Previous day" onClick={() => setDate(shift(date, -1))}>
            <ChevronLeftIcon />
          </Button>
          <input
            type="date"
            aria-label="Day"
            value={date}
            max={today()}
            onChange={(event) => event.target.value && setDate(event.target.value)}
          />
          <Button
            variant="outlined"
            aria-label="Next day"
            onClick={() => setDate(shift(date, 1))}
            disabled={date >= today()}
          >
            <ChevronRightIcon />
          </Button>
        </div>
        <div className="actions">
          <Button variant="outlined" onClick={onBack}>
            Back
          </Button>
          <Button variant="outlined" onClick={onLock}>
            Lock
          </Button>
        </div>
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
