/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { lazy, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from "react"
import { FailureCard, StatusCard } from "../components/features/history/DayStatus.tsx"
import { distance, duration, endOf, startOf, stayTitle } from "../components/features/history/entryText.ts"
import { ExportButton } from "../components/features/history/ExportButton.tsx"
import { SpeedChart } from "../components/features/history/SpeedChart.tsx"
import { UnreadableNote } from "../components/features/history/UnreadableNote.tsx"
import { averageSpeed, speed, tripLine, tripTitle } from "../components/features/history/tripText.ts"
import { BackLink } from "../components/ui/BackLink.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorBoundary } from "../components/ui/ErrorBoundary.tsx"
import { CalendarIcon } from "../components/ui/icons.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { useDay } from "../hooks/useDay.ts"
import { usePlaces } from "../hooks/usePlaces.ts"
import { countOf } from "../history/points.ts"
import { pointAt, speedProfile } from "../history/speedProfile.ts"
import { type Entry, timelineOf, tripAt } from "../history/timeline.ts"
import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import { longDate, shortDate, today } from "../utils/dates.ts"
import "../components/features/map/MapFrame.css"
import "./detail.css"
import "./TripPage.css"

const DayMap = lazy(() => import("../components/features/map/DayMap.tsx").then(({ DayMap }) => ({ default: DayMap })))

const SAMPLES = 120
const NO_ENTRIES: Entry[] = []
const NO_PLACES: NamedPlace[] = []
// Nothing dims, and the fit leaves no room for a card, since no card names the trip over the map.
const NO_SELECTION: number[] = []
const ignore = () => {}

type Props = {
  recoveryKey: Uint8Array
  version: string
  /** The local date the day view shows the trip on. */
  date: string
  /** The trip's first point, in Unix seconds. */
  start: number
  accountMenu: ReactNode
  onBack: () => void
  onSignedOut: () => void
}

/** One trip of a day, read as the day view reads its day: the route between the stays it joins, its speed and its numbers. */
export function TripPage({ recoveryKey, version, date, start, accountMenu, onBack, onSignedOut }: Props) {
  const range = useMemo(() => ({ from: date, to: date }), [date])
  const { state, retry, unreadable } = useDay(recoveryKey, range, onSignedOut)
  const { places } = usePlaces(recoveryKey, onSignedOut)
  const found = state.kind === "points" ? state.day : null
  const shown = useMemo(
    () => (found ? tripAt(timelineOf(found.points, places ?? NO_PLACES).entries, start) : null),
    [found, places, start]
  )
  const entries = useMemo(
    () => (shown ? [shown.from, shown.entry, shown.to].filter((entry) => entry !== null) : NO_ENTRIES),
    [shown]
  )
  const speeds = useMemo(() => (shown ? speedProfile(shown.entry.trip.locations, SAMPLES) : null), [shown])
  const [sample, setSample] = useState<number | null>(null)
  const marked =
    shown && speeds && sample !== null ? pointAt(shown.entry.trip.locations, sample, speeds.values.length) : null
  const now = today()
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => heading.current?.focus(), [])

  return (
    <>
      <div className="detail-head">
        <BackLink label={shortDate(date)} onClick={onBack} />
        <div className="detail-title">
          <PageHeading
            ref={heading}
            title={shown ? tripTitle(shown.entry, shown.from, shown.to) : "Trip"}
            subtitle={shown ? tripLine(shown.entry) : undefined}
          />
          <ExportButton trips={shown ? [shown.entry.trip] : []} range={range} today={now} alone />
          {accountMenu}
        </div>
      </div>
      <p className="visually-hidden" role="status">
        {state.kind === "loading" ? `Loading ${longDate(date)}` : ""}
      </p>
      <UnreadableNote count={unreadable} single />
      <div className="detail">
        <div className="detail-main">
          <div className="trip-map">
            <ErrorBoundary
              fallback={
                <div className="day-map day-map-failed" role="alert">
                  The map couldn't load. Reload the page to try again.
                </div>
              }
            >
              <Suspense fallback={<div className="day-map" />}>
                <DayMap
                  entries={entries}
                  selected={NO_SELECTION}
                  label="Map of the trip"
                  onSelect={ignore}
                  position={marked && [marked.longitude, marked.latitude]}
                  fitOnce
                >
                  {null}
                </DayMap>
              </Suspense>
            </ErrorBoundary>
            {state.kind === "loading" && (
              <p className="day-status-loading floating" aria-hidden="true">
                Loading {longDate(date)}
              </p>
            )}
            {state.kind === "failed" && (
              <FailureCard key={state.at} failure={state} single version={version} onRetry={retry} />
            )}
            {state.kind !== "loading" && state.kind !== "failed" && !shown && (
              <StatusCard
                icon={<CalendarIcon size={24} />}
                title="Trip not found"
                text="No trip starts at this time on this day."
              >
                <div className="actions">
                  <Button onClick={onBack}>Open day</Button>
                </div>
              </StatusCard>
            )}
          </div>
          {shown && speeds && speeds.values.length > 0 && speeds.max > 0 && (
            <SpeedChart entry={shown.entry} speeds={speeds} hovered={sample} onHover={setSample} />
          )}
        </div>
        <div className="detail-side trip-side">
          {shown && speeds && (
            <Rows titled label="Details">
              <Row label="From">
                <span>{shown.from ? `${stayTitle(shown.from)} · ${startOf(shown.entry)}` : startOf(shown.entry)}</span>
              </Row>
              <Row label="To">
                <span>{shown.to ? `${stayTitle(shown.to)} · ${endOf(shown.entry)}` : endOf(shown.entry)}</span>
              </Row>
              <Row label="Distance">
                <span>{distance(shown.entry.trip.distance)}</span>
              </Row>
              <Row label="Duration">
                <span>{duration(shown.entry.trip.endTime - shown.entry.trip.startTime)}</span>
              </Row>
              <Row label="Avg speed">
                <span>{speed(averageSpeed(shown.entry))}</span>
              </Row>
              {speeds.max > 0 && (
                <Row label="Max speed">
                  <span>{speed(speeds.max)}</span>
                </Row>
              )}
              <Row label="Points">
                <span>{countOf(shown.entry.trip.locations.map(({ point }) => point)).toLocaleString()}</span>
              </Row>
            </Rows>
          )}
        </div>
      </div>
    </>
  )
}
