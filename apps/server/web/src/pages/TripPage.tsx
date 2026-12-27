/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { FailureCard, StatusCard } from "../components/features/history/DayStatus.tsx"
import { clock, distance, duration, endOf, startOf, stayTitle } from "../components/features/history/entryText.ts"
import { ExportButton } from "../components/features/history/ExportButton.tsx"
import { SpeedChart } from "../components/features/history/SpeedChart.tsx"
import { PointCard } from "../components/features/history/PointCard.tsx"
import { UnreadableNote } from "../components/features/history/UnreadableNote.tsx"
import { averageSpeed, SPLIT_BLOCKED, speed, tripLine, tripTitle } from "../components/features/history/tripText.ts"
import { BackLink } from "../components/ui/BackLink.tsx"
import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"
import { ErrorBoundary } from "../components/ui/ErrorBoundary.tsx"
import { CalendarIcon } from "../components/ui/icons.tsx"
import { LinkButton } from "../components/ui/LinkButton.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { Snackbar } from "../components/ui/Snackbar.tsx"
import { useDay } from "../hooks/useDay.ts"
import { usePlaces } from "../hooks/usePlaces.ts"
import { useTrash } from "../hooks/useTrash.ts"
import { type EditNote, storeWithUndo, useTripEdits } from "../hooks/useTripEdits.ts"
import { countOf, zoneOf } from "../history/points.ts"
import { pointAt, speedProfile } from "../history/speedProfile.ts"
import { type Entry, type Stay, timelineOf, tripAt, tripWith } from "../history/timeline.ts"
import { timesOf, withoutTrash } from "../history/trash.ts"
import { splitAt } from "../history/tripEditing.ts"
import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import { splitBlockedReason } from "../../../../../packages/shared/src/trips.ts"
import { longDate, shortDate, today } from "../utils/dates.ts"
import "../components/features/map/MapFrame.css"
import "./detail.css"
import "./TripPage.css"

const DayMap = lazy(() => import("../components/features/map/DayMap.tsx").then(({ DayMap }) => ({ default: DayMap })))

const SAMPLES = 120
const NO_ENTRIES: Entry[] = []
const NO_PLACES: NamedPlace[] = []
// Nothing dims, and the fit leaves no room for a card, so the point card can cover the start of the route.
const NO_SELECTION: number[] = []

type Props = {
  recoveryKey: Uint8Array
  version: string
  /** The local date the day view shows the trip on. */
  date: string
  /** The trip's first point, in Unix seconds. */
  start: number
  accountMenu: ReactNode
  /** The trip starts at another point now, since its first one went to the trash or came back. */
  onStart: (start: number) => void
  /** Opens the trip's date with the entry that starts at `selected` picked. */
  onOpenDay: (selected: number) => void
  /** Opens the map layers in Settings, for an admin. */
  onManageLayers?: () => void
}

/** One trip of a day, read as the day view reads its day: the route between the stays it joins, its speed and its numbers. */
export function TripPage({
  recoveryKey,
  version,
  date,
  start,
  accountMenu,
  onStart,
  onOpenDay,
  onManageLayers
}: Props) {
  const onBack = () => onOpenDay(start)
  const range = useMemo(() => ({ from: date, to: date }), [date])
  const { state, retry, hide, show, unreadable } = useDay(recoveryKey, range)
  const { places } = usePlaces(recoveryKey)
  const tripEdits = useTripEdits(recoveryKey)
  const found = state.kind === "points" ? state.day : null
  const timeline = useMemo(
    () => (found ? timelineOf(found.points, places ?? NO_PLACES, tripEdits.edits) : null),
    [found, places, tripEdits.edits]
  )
  const shown = useMemo(() => (timeline ? tripAt(timeline.entries, start) : null), [timeline, start])
  const entries = useMemo(
    () => (shown ? [shown.from, shown.entry, shown.to].filter((entry) => entry !== null) : NO_ENTRIES),
    [shown]
  )
  const speeds = useMemo(() => (shown ? speedProfile(shown.entry.trip.locations, SAMPLES) : null), [shown])
  const [sample, setSample] = useState<number | null>(null)
  const [pinnedAt, setPinnedAt] = useState<number | null>(null)
  const [trashed, setTrashed] = useState<number | null>(null)
  const [note, setNote] = useState<EditNote | null>(null)
  const closeNote = useCallback(() => setNote(null), [])
  const trash = useTrash(recoveryKey, { hide, show }, setNote)
  const points = shown?.entry.trip.locations
  const pinIndex = points?.findIndex((point) => point.timestamp === pinnedAt) ?? -1
  const pinned = pinIndex < 0 ? null : pinIndex
  const marked =
    points && speeds && sample !== null
      ? pointAt(points, sample, speeds.values.length)
      : pinned !== null
        ? points![pinned]
        : null
  const now = today()
  const heading = useRef<HTMLHeadingElement>(null)
  const latest = useRef(found)
  latest.current = found
  const chart = useRef<HTMLDivElement>(null)
  const hasChart = speeds !== null && speeds.values.length > 0 && speeds.max > 0

  useEffect(() => heading.current?.focus(), [])

  const blocked =
    timeline && shown && pinned !== null
      ? splitBlockedReason(timeline.track, shown.entry.trip.startIndex + pinned, timeline.edits)
      : null
  const pinTime = pinned === null ? null : clock(points![pinned].timestamp, zoneOf(points![pinned].point))
  const pinSpeed = pinned === null ? null : speeds?.speeds[pinned]
  const pinSpeedText = pinSpeed == null ? null : speed(pinSpeed)
  const pinBlocked = blocked && SPLIT_BLOCKED[blocked]

  async function split() {
    if (tripEdits.storing) return
    const change = splitAt(timeline!.track, shown!.entry.trip.startIndex + pinned!, timeline!.edits)
    if (!(await storeWithUndo(tripEdits.store, change, "Trip split", setNote))) return
    setPinnedAt(null)
    heading.current?.focus()
  }

  /** Moves the picked point to the trash and picks the next one, since a wrong jump is often several points. */
  async function trashPoint() {
    const at = points![pinned!].timestamp
    const content = timesOf("point", found!.points, (point) => point.at === at)!
    const entry = await trash.move(content, "Point moved to trash", () => {
      if (!heading.current) return
      onStart(start)
      setPinnedAt(at)
    })
    // The answer can come after the page closed or an Undo brought a point back.
    if (!entry || !heading.current || !latest.current) return
    const next = points!.find(({ timestamp }) => timestamp > at) ?? points!.findLast(({ timestamp }) => timestamp < at)
    const left = withoutTrash(latest.current.points, [entry])
    const trip = next && tripWith(timelineOf(left, places ?? NO_PLACES, tripEdits.edits).entries, next.timestamp)
    if (trip) onStart(trip.startTime)
    else heading.current?.focus()
    setPinnedAt((picked) => (picked !== at ? picked : trip ? next.timestamp : null))
  }

  async function trashTrip() {
    const { startTime: first, endTime: last } = shown!.entry.trip
    const content = timesOf("trip", found!.points, ({ at }) => at >= first && at <= last)!
    if (!(await trash.move(content, "Trip moved to trash", () => setTrashed(null)))) return
    setTrashed(start)
    heading.current?.focus()
  }

  // The card goes, so the focus stays on the map it was over, which may be on the whole screen.
  function unpin() {
    setPinnedAt(null)
    ;(document.querySelector<HTMLElement>(".day-map canvas") ?? chart.current ?? heading.current)?.focus()
  }

  const pin = (index: number | null) => setPinnedAt(index === null ? null : points![index].timestamp)

  const pointCard = pinTime && (
    <PointCard
      time={pinTime}
      sub={pinBlocked || pinSpeedText}
      onSplit={tripEdits.ready && !blocked ? split : undefined}
      onTrash={trashPoint}
      onClose={unpin}
    />
  )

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
                <div className="day-map day-map-failed">
                  <p role="alert">The map couldn't load. Reload the page to try again.</p>
                  {pointCard}
                </div>
              }
            >
              <Suspense fallback={<div className="day-map">{pointCard}</div>}>
                <DayMap
                  entries={entries}
                  selected={NO_SELECTION}
                  label="Map of the trip"
                  onSelect={() => setPinnedAt(null)}
                  position={marked && [marked.longitude, marked.latitude]}
                  fitOnce
                  dots={shown?.entry ?? null}
                  onDot={pin}
                  onManageLayers={onManageLayers}
                >
                  {pointCard}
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
            {state.kind !== "loading" && state.kind !== "failed" && !shown && (tripEdits.ready || tripEdits.failed) && (
              <StatusCard
                icon={<CalendarIcon size={24} />}
                title={trashed === start ? "This trip is in the trash" : "Trip not found"}
                text={
                  trashed === start
                    ? "You can restore it under Settings › Trash for 30 days."
                    : "No trip starts at this time on this day."
                }
              >
                <div className="actions">
                  <Button onClick={onBack}>Open day</Button>
                </div>
              </StatusCard>
            )}
          </div>
          {shown && speeds && hasChart && (
            <SpeedChart
              ref={chart}
              entry={shown.entry}
              speeds={speeds}
              hovered={sample}
              onHover={setSample}
              pinned={pinned}
              onPin={pin}
              pinText={pinTime && [pinTime, pinSpeedText, pinBlocked].filter(Boolean).join(", ")}
            />
          )}
        </div>
        <div className="detail-side trip-side">
          {shown && speeds && (
            <Rows titled label="Details">
              <Row label="From">
                <span>
                  {shown.from && <StayLink stay={shown.from} onOpen={onOpenDay} />}
                  {shown.from && " · "}
                  {startOf(shown.entry)}
                </span>
              </Row>
              <Row label="To">
                <span>
                  {shown.to && <StayLink stay={shown.to} onOpen={onOpenDay} />}
                  {shown.to && " · "}
                  {endOf(shown.entry)}
                </span>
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
          {shown && (
            <Card tight aria-labelledby="trip-edit-title">
              <h2 id="trip-edit-title">Not right?</h2>
              <p>
                {tripEdits.failed
                  ? "Your trip edits couldn't be read, so this trip can't be split here."
                  : `Pick a point on the route${hasChart ? " or the speed chart" : ""} to split the trip there or to move a wrong point to the trash. If the trip belongs with the one before or after, open the stay between them under From or To and merge there.`}
              </p>
              {(tripEdits.ready || tripEdits.failed) && (
                <Button variant="plain" onClick={trashTrip}>
                  Move trip to trash
                </Button>
              )}
            </Card>
          )}
        </div>
      </div>
      {note && (
        <Snackbar
          key={note.key}
          message={note.message}
          action={note.undo ? { label: "Undo", onClick: note.undo } : undefined}
          onClose={closeNote}
        />
      )}
    </>
  )
}

/** A stay's name that opens the day with the stay picked, where it can be named and the trips around it merged. */
function StayLink({ stay, onOpen }: { stay: Stay; onOpen: (selected: number) => void }) {
  return <LinkButton onClick={() => onOpen(stay.start)}>{stayTitle(stay)}</LinkButton>
}
