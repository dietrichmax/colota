/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { FailureCard, StatusCard } from "../components/features/history/DayStatus.tsx"
import { distance, duration } from "../components/features/history/entryText.ts"
import { ExportButton } from "../components/features/history/ExportButton.tsx"
import { TripDetails } from "../components/features/history/TripDetails.tsx"
import { TripSpeed } from "../components/features/history/TripSpeed.tsx"
import { UnreadableNote } from "../components/features/history/UnreadableNote.tsx"
import { averageSpeed, speed, tripLine } from "../components/features/history/tripText.ts"
import { LazyDayMap } from "../components/features/map/LazyDayMap.tsx"
import { TripPhotos } from "../components/features/photos/TripPhotos.tsx"
import { Button } from "../components/ui/Button.tsx"
import { DetailHead } from "../components/ui/DetailHead.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { CalendarIcon } from "../components/ui/icons.tsx"
import { Snackbar } from "../components/ui/Snackbar.tsx"
import { Stats } from "../components/ui/Stats.tsx"
import { useDay } from "../hooks/useDay.ts"
import { useDayPhotos } from "../hooks/useDayPhotos.ts"
import { usePlaces } from "../hooks/usePlaces.ts"
import { useTrash } from "../hooks/useTrash.ts"
import { type EditNote, storeWithUndo, useTripEdits } from "../hooks/useTripEdits.ts"
import { pointAt, speedProfile } from "../history/speedProfile.ts"
import { type Entry, timelineOf, tripAt, tripWith } from "../history/timeline.ts"
import { timesOf, withoutTrash } from "../history/trash.ts"
import { splitAt } from "../history/tripEditing.ts"
import { photosByEntry } from "../photos/photosByEntry.ts"
import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import { splitBlockedReason } from "../../../../../packages/shared/src/trips.ts"
import { longDate, shortDate, today } from "../utils/dates.ts"
import "./TripPage.css"

const SAMPLES = 120
const NO_ENTRIES: Entry[] = []
const NO_PLACES: NamedPlace[] = []
// Nothing dims.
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

/** One trip of a day, read as the day view reads its day: its numbers beside its route between the stays it joins, with its speed under it. */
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
  // Asked for at once, since they push the details down when they come.
  const photos = useDayPhotos(recoveryKey, date, setNote)
  const taken = useMemo(
    () =>
      timeline && shown && photos.data
        ? photosByEntry(timeline.entries, places ?? NO_PLACES, photos.data.photos, photos.choices).get(shown.entry)
        : undefined,
    [timeline, shown, places, photos.data, photos.choices]
  )
  const tripPhotos = useMemo(() => new Map(shown && taken ? [[shown.entry, taken]] : []), [shown, taken])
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
  const side = useRef<HTMLDivElement>(null)
  const hasChart = speeds !== null && speeds.values.length > 0 && speeds.max > 0

  useEffect(() => heading.current?.focus(), [])

  const blocked =
    timeline && shown && pinned !== null
      ? splitBlockedReason(timeline.track, shown.entry.trip.startIndex + pinned, timeline.edits)
      : null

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

  const pin = (index: number | null) => setPinnedAt(index === null ? null : points![index].timestamp)

  function unpinOnEscape({ key, target }: KeyboardEvent<HTMLElement>) {
    if (key !== "Escape" || pinned === null || (target as Element).closest("dialog")) return
    pin(null)
    // The buttons go with the point.
    if ((target as Element).closest(".trip-point")) (chart.current ?? heading.current)?.focus()
  }

  return (
    <>
      <div className="workspace detail">
        <div className="workspace-panel">
          <DetailHead
            ref={heading}
            back={shortDate(date)}
            onBack={onBack}
            title={shown ? `Trip ${shown.entry.trip.index}` : "Trip"}
          >
            <ExportButton trips={shown ? [shown.entry.trip] : []} range={range} today={now} alone />
            {accountMenu}
          </DetailHead>
          <p className="visually-hidden" role="status">
            {state.kind === "loading" ? `Loading ${longDate(date)}` : ""}
          </p>
          {shown && <p className="side-note detail-line">{tripLine(date, shown.from, shown.to)}</p>}
          <UnreadableNote count={unreadable} single />
          {shown && (
            <Stats
              stats={[
                { value: distance(shown.entry.trip.distance), label: "distance" },
                { value: duration(shown.entry.trip.endTime - shown.entry.trip.startTime), label: "duration" },
                { value: speed(averageSpeed(shown.entry)), label: "on average" }
              ]}
            />
          )}
          {shown && speeds && (
            <TripDetails
              trip={shown}
              entries={timeline!.entries}
              maxSpeed={speeds.max}
              hasChart={hasChart}
              editsFailed={tripEdits.failed}
              onOpenStay={onOpenDay}
              onTrash={tripEdits.ready || tripEdits.failed ? trashTrip : undefined}
            >
              {photos.failed && <ErrorMessage onRetry={photos.reload}>Photos couldn't be loaded.</ErrorMessage>}
              {taken && (
                <TripPhotos entry={shown.entry} photos={taken} source={photos.data!.source} onHide={photos.hide} />
              )}
            </TripDetails>
          )}
        </div>
        <div ref={side} className="workspace-map trip-side" onKeyDown={unpinOnEscape}>
          <div className="trip-map">
            <LazyDayMap
              entries={entries}
              selected={NO_SELECTION}
              label="Map of the trip"
              onSelect={() => setPinnedAt(null)}
              position={marked && [marked.longitude, marked.latitude]}
              fitOnce
              dots={shown?.entry ?? null}
              onDot={pin}
              onManageLayers={onManageLayers}
              photos={photos.data ? { byEntry: tripPhotos, source: photos.data.source, onHide: photos.hide } : null}
              screen={side}
            />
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
          {shown && speeds && (
            <TripSpeed
              entry={shown.entry}
              speeds={speeds}
              hasChart={hasChart}
              hovered={sample}
              onHover={setSample}
              pinned={pinned}
              onPin={pin}
              blocked={blocked}
              onSplit={tripEdits.ready ? split : undefined}
              onTrash={trashPoint}
              chart={chart}
            />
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
