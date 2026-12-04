/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useState } from "react"
import { readDays } from "../api.ts"
import { Button } from "../components/Button.tsx"
import { Card } from "../components/Card.tsx"
import { ErrorMessage } from "../components/ErrorMessage.tsx"
import { PageHeading } from "../components/PageHeading.tsx"
import { Row, Rows } from "../components/Rows.tsx"
import { TextField } from "../components/TextField.tsx"
import { type LocalDay, pointsOf } from "../history/day.ts"
import { type Point, UNKNOWN, zoneOf } from "../history/points.ts"

const today = () => new Date().toLocaleDateString("en-CA")

function shift(date: string, days: number): string {
  const day = new Date(`${date}T12:00:00Z`)
  day.setUTCDate(day.getUTCDate() + days)
  return day.toISOString().slice(0, 10)
}

const timeOf = (point: Point) =>
  new Date(point.at * 1000).toLocaleTimeString(undefined, { timeStyle: "short", timeZone: zoneOf(point) })

function placeOf(point: Point): string {
  const place = `${(point.lat / 1e7).toFixed(5)}, ${(point.lon / 1e7).toFixed(5)}`
  return point.accuracy === UNKNOWN ? place : `${place} ±${point.accuracy} m`
}

type Props = { recoveryKey: Uint8Array; onLock: () => void; onBack: () => void }

export function DayPage({ recoveryKey, onLock, onBack }: Props) {
  const [date, setDate] = useState(today)
  const [day, setDay] = useState<LocalDay | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const loading = new AbortController()
    setDay(null)
    setFailed(false)
    pointsOf(recoveryKey, date, (from, to) => readDays(from, to, loading.signal)).then(
      (found) => !loading.signal.aborted && setDay(found),
      () => !loading.signal.aborted && setFailed(true)
    )
    return () => loading.abort()
  }, [recoveryKey, date, attempt])

  const points = day?.points ?? []
  return (
    <>
      <PageHeading title="History" />
      <Card>
        <TextField
          label="Day"
          type="date"
          value={date}
          max={today()}
          onChange={(event) => event.target.value && setDate(event.target.value)}
        />
        <div className="actions">
          <Button variant="outlined" onClick={() => setDate(shift(date, -1))}>
            Previous day
          </Button>
          <Button variant="outlined" onClick={() => setDate(shift(date, 1))} disabled={date >= today()}>
            Next day
          </Button>
        </div>
      </Card>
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
      {!day && !failed && <p role="status">Loading…</p>}
      {day && (
        <Rows label={points.length === 1 ? "1 point" : `${points.length} points`} titled>
          {points.length === 0 && <Row label="Nothing was recorded on this day" />}
          {points.map((point, i) => (
            <Row key={i} label={timeOf(point)}>
              <span>{placeOf(point)}</span>
            </Row>
          ))}
        </Rows>
      )}
      <div className="actions">
        <Button variant="outlined" onClick={onBack}>
          Back
        </Button>
        <Button variant="outlined" onClick={onLock}>
          Lock
        </Button>
      </div>
    </>
  )
}
