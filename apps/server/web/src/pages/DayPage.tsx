/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { rangeText, today } from "../utils/dates.ts"
import { DayPicker } from "../components/features/history/DayPicker.tsx"
import { daySub } from "../components/features/history/entryText.ts"
import { DayStatus } from "../components/features/history/DayStatus.tsx"
import { DaySummary } from "../components/features/history/DaySummary.tsx"
import { DayTabs, type DayView } from "../components/features/history/DayTabs.tsx"
import { ErrorBoundary } from "../components/ui/ErrorBoundary.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { DayMenu } from "../components/features/history/DayMenu.tsx"
import { ExportButton } from "../components/features/history/ExportButton.tsx"
import { Snackbar } from "../components/ui/Snackbar.tsx"
import { SpanSwitch } from "../components/features/history/SpanSwitch.tsx"
import { RangeSummary } from "../components/features/history/RangeSummary.tsx"
import { SelectedDay } from "../components/features/history/SelectedDay.tsx"
import { SelectedEntry } from "../components/features/history/SelectedEntry.tsx"
import { TimeSpanDialog } from "../components/features/history/TimeSpanDialog.tsx"
import { UnreadableNote } from "../components/features/history/UnreadableNote.tsx"
import { NamePlaceDialog } from "../components/features/places/NamePlaceDialog.tsx"
import { useDay } from "../hooks/useDay.ts"
import { usePlaces } from "../hooks/usePlaces.ts"
import { useTrash } from "../hooks/useTrash.ts"
import { type EditNote, storeWithUndo, useTripEdits } from "../hooks/useTripEdits.ts"
import { countOf } from "../history/points.ts"
import { type TimeSpan, visitSpan, WHOLE_DAY } from "../history/timeSpan.ts"
import { timesOf } from "../history/trash.ts"
import { mergeTrips } from "../history/tripEditing.ts"
import { type NamedPlace, newPlaceTakes, withPlace } from "../../../../../packages/shared/src/places.ts"
import { anchorOf, type DateRange, type Span, spanRange, unitOf } from "../history/range.ts"
import { rangeDaysOf } from "../history/rangeDays.ts"
import { type Entry, indexAt, type Stay, startTime, timelineOf, type TripEntry } from "../history/timeline.ts"
import { placeAt } from "../../../../../packages/shared/src/stays.ts"
import { routeHash } from "../utils/route.ts"
import "../components/features/history/DayHeader.css"
import "../components/features/map/MapFrame.css"
import "./DayPage.css"

const DayMap = lazy(() => import("../components/features/map/DayMap.tsx").then(({ DayMap }) => ({ default: DayMap })))

/**
 * The open days, the start time of the selected entry on a single day and the selected day of a range, which outlive
 * a lock; they hold no point.
 */
export type DayPlace = DateRange & { selected: number | null; day: string | null }

const NO_ENTRIES: Entry[] = []
const NO_PLACES: NamedPlace[] = []

type Props = {
  recoveryKey: Uint8Array
  version: string
  place: DayPlace
  accountMenu: ReactNode
  onPlace: (place: DayPlace) => void
  onAddPhone: () => void
  onImport: () => void
  onOpenTrash: () => void
  /** Opens the map layers in Settings, for an admin. */
  onManageLayers?: () => void
  onOpenTrip: (date: string, start: number) => void
  onOpenPlace: (placeId: string) => void
}

export function DayPage({
  recoveryKey,
  version,
  place,
  accountMenu,
  onPlace,
  onAddPhone,
  onImport,
  onOpenTrash,
  onManageLayers,
  onOpenTrip,
  onOpenPlace
}: Props) {
  const { from, to, preset, selected } = place
  const range = useMemo(() => ({ from, to }), [from, to])
  // The preset only names the range, so picking another one for the same dates reloads nothing.
  const named = { from, to, preset }
  const single = from === to
  const now = today()
  const { state, retry, hide, show, unreadable } = useDay(recoveryKey, range)
  const [view, setView] = useState<DayView>("map")
  const focusPicked = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const savedPlace = useRef(false)
  const [note, setNote] = useState<EditNote | null>(null)
  // A merge that ends after the user moved on leaves the day and the pick they moved to.
  const shownPlace = useRef(place)
  shownPlace.current = place
  const closeNote = useCallback(() => setNote(null), [])
  const trash = useTrash(recoveryKey, { hide, show }, setNote)
  const [span, setSpan] = useState<TimeSpan | null>(null)
  const { places, change } = usePlaces(recoveryKey)
  const tripEdits = useTripEdits(recoveryKey)
  const [naming, setNaming] = useState<Stay | null>(null)

  useEffect(() => {
    if (naming || !savedPlace.current) return
    savedPlace.current = false
    // The button that opened the dialog can give way to another once the place is saved.
    if (document.activeElement === document.body) document.getElementById("selected-entry")?.focus()
  }, [naming])

  useEffect(() => {
    if (view !== "map" || !focusPicked.current) return
    focusPicked.current = false
    document.getElementById("selected-entry")?.focus()
  }, [view])

  const found = state.kind === "points" ? state.day : null
  const timeline = useMemo(
    () => timelineOf(single ? (found?.points ?? []) : [], places ?? NO_PLACES, tripEdits.edits),
    [found, single, places, tripEdits.edits]
  )
  const days = useMemo(
    () => (single || !found ? null : rangeDaysOf(found.points, places ?? NO_PLACES, tripEdits.edits)),
    [found, single, places, tripEdits.edits]
  )
  const trips = useMemo(
    () =>
      (single ? timeline.entries : (days?.entries ?? []))
        .flatMap((entry) => (entry.kind === "trip" ? [entry.trip] : []))
        .sort((a, b) => a.startTime - b.startTime),
    [single, timeline, days]
  )
  const shown = indexAt(timeline.entries, selected)
  const picked = shown === null ? null : timeline.entries[shown]
  const pickedStay = picked?.kind === "stay" ? picked : null
  const pickedPlace = pickedStay && places ? placeAt(pickedStay, places) : null
  const before = pickedStay ? timeline.entries[shown! - 1] : undefined
  const after = pickedStay ? timeline.entries[shown! + 1] : undefined
  const around = before?.kind === "trip" && after?.kind === "trip" ? ([before, after] as const) : null
  const shownDay = days?.days.findIndex((day) => day.date === place.day) ?? -1
  const listed = found !== null || state.kind === "loading"

  const pick = (next: DateRange) => onPlace({ ...next, selected: null, day: null })
  const openDay = (date: string) => pick({ from: date, to: date })
  const switchSpan = (span: Span) => pick(spanRange(span, anchorOf(range, now, place.day)))
  const select = (entry: number | null) =>
    onPlace({ ...place, selected: entry === null ? null : startTime(timeline.entries[entry]) })
  const selectDay = (date: string | null) => onPlace({ ...place, day: date })
  const selectOnMap = (entry: number | null) => selectDay(entry === null ? null : days!.days[days!.dayOf[entry]].date)
  function selectInList(entry: number | null) {
    select(entry)
    if (entry === null) return
    showOnMap()
  }
  function selectDayInList(date: string | null) {
    selectDay(date)
    if (date === null) return
    showOnMap()
  }
  // The card that held the focus goes, so the focus stays on the map it was over.
  const focusMap = () => (document.querySelector<HTMLElement>(".day-map canvas") ?? heading.current)?.focus()
  function showOnMap() {
    // Under 700px the list hides the map; the move tells a screen reader where the entry went.
    focusPicked.current = view === "trips"
    setView("map")
  }
  /** Moves the picked trip to the trash, or asks for the time span of the picked stay. */
  async function trashEntry() {
    if (picked!.kind === "trip") {
      const { startTime: first, endTime: last } = picked!.trip
      const content = timesOf("trip", found!.points, ({ at }) => at >= first && at <= last)
      if (!(await trash.move(content!, "Trip moved to trash")) || shownPlace.current !== place || !heading.current)
        return
      select(null)
      return focusMap()
    }
    setSpan(visitSpan(picked!, before, after))
  }
  /** Joins the trips on both sides of the picked stop and picks the trip they make. */
  async function merge([earlier, later]: readonly [TripEntry, TripEntry]) {
    if (tripEdits.storing) return
    const change = mergeTrips(timeline.track, earlier.trip, later.trip, timeline.edits)
    if (!(await storeWithUndo(tripEdits.store, change, "Trips merged", setNote)) || shownPlace.current !== place) return
    onPlace({ ...place, selected: earlier.trip.startTime })
    // The button goes with the stop, so the focus moves to the card, which now names the trip.
    requestAnimationFrame(() => document.getElementById("selected-entry")?.focus())
  }

  return (
    <>
      <div className="workspace" data-view={listed ? view : "map"}>
        <div className="workspace-panel">
          <div className="day-header">
            <h1 ref={heading} tabIndex={-1}>
              History
            </h1>
            <DayPicker range={named} today={now} onChange={pick} />
            {single && (
              // Held empty while a day loads or has no points, so stepping days doesn't move the page.
              <p className="day-glance">
                {found ? daySub(timeline.distance, trips.length, timeline.moving) : "\u00a0"}
              </p>
            )}
            <div className="day-actions">
              <ExportButton trips={trips} range={range} today={now} />
              <DayMenu
                range={range}
                today={now}
                points={found ? countOf(found.points) : 0}
                send={trash.send}
                onMoved={(entry) => trash.moved(entry, single ? "Day moved to trash" : "Days moved to trash")}
                onTimeSpan={() => setSpan(WHOLE_DAY)}
              />
              {accountMenu}
            </div>
            <SpanSwitch range={range} onPick={switchSpan} />
          </div>
          <p className="visually-hidden" role="status">
            {state.kind === "loading" ? `Loading ${rangeText(range, now)}` : ""}
          </p>
          <UnreadableNote count={unreadable} single={single} />
          {tripEdits.failed && (
            <ErrorMessage>Your trip edits couldn't be read, so the trips show as they were recorded.</ErrorMessage>
          )}
          {listed && (
            <DayTabs
              view={view}
              listLabel={single ? "Trips" : unitOf(range) === "year" ? "Months" : "Days"}
              onChange={setView}
            />
          )}
          {listed &&
            (single ? (
              <DaySummary id="day-view-trips" timeline={found && timeline} selected={shown} onSelect={selectInList} />
            ) : (
              <RangeSummary
                id="day-view-trips"
                range={named}
                today={now}
                found={days}
                selected={shownDay >= 0 ? place.day : null}
                onSelect={selectDayInList}
                onOpenMonth={(month) => pick(spanRange("month", month))}
              />
            ))}
        </div>
        <div className="day-stage workspace-map" id="day-view-map">
          <ErrorBoundary
            fallback={
              <div className="day-map day-map-failed" role="alert">
                The map couldn't load. Reload the page to try again.
              </div>
            }
          >
            <Suspense fallback={<div className="day-map" />}>
              {single ? (
                <DayMap
                  entries={timeline.entries}
                  selected={shown === null ? [] : [shown]}
                  label="Map of the day"
                  onSelect={select}
                  onManageLayers={onManageLayers}
                >
                  {picked && (
                    <SelectedEntry
                      entry={picked}
                      onName={places && pickedStay && newPlaceTakes(pickedStay, pickedPlace) ? setNaming : undefined}
                      onMerge={around && tripEdits.ready ? () => merge(around) : undefined}
                      details={
                        picked.kind === "trip"
                          ? {
                              href: routeHash({ page: "trip", tab: null, date: from, start: picked.trip.startTime }),
                              onOpen: () => onOpenTrip(from, picked.trip.startTime)
                            }
                          : pickedPlace
                            ? {
                                href: routeHash({ page: "places", tab: null, placeId: pickedPlace.id }),
                                onOpen: () => onOpenPlace(pickedPlace.id)
                              }
                            : undefined
                      }
                      onTrash={trashEntry}
                      onClose={() => {
                        select(null)
                        focusMap()
                      }}
                    />
                  )}
                </DayMap>
              ) : (
                <DayMap
                  entries={days?.entries ?? NO_ENTRIES}
                  selected={days ? days.dayOf.flatMap((day, entry) => (day === shownDay ? [entry] : [])) : []}
                  oneColor
                  label="Map of these days"
                  onSelect={selectOnMap}
                  onManageLayers={onManageLayers}
                >
                  {shownDay >= 0 && (
                    <SelectedDay
                      day={days!.days[shownDay]}
                      onOpen={() => {
                        openDay(place.day!)
                        // The card leaves with the range, so the focus moves to the dates, which now name the day.
                        document.getElementById("day-picker-date")?.focus()
                      }}
                      onClose={() => {
                        selectDay(null)
                        focusMap()
                      }}
                    />
                  )}
                </DayMap>
              )}
            </Suspense>
          </ErrorBoundary>
          {state.kind !== "points" && (
            <DayStatus
              key={state.kind === "failed" ? state.at : state.kind}
              state={state}
              range={range}
              today={now}
              version={version}
              onPick={pick}
              onRetry={retry}
              onAddPhone={onAddPhone}
              onImport={onImport}
              onOpenTrash={onOpenTrash}
            />
          )}
        </div>
      </div>
      {naming && (
        <NamePlaceDialog
          key={naming.start}
          at={naming}
          place={null}
          onSave={async (place) => {
            await change((list) => withPlace(list, place))
            savedPlace.current = true
          }}
          onClose={() => setNaming(null)}
        />
      )}
      {span && found && (
        <TimeSpanDialog
          date={from}
          points={found.points}
          span={span}
          send={trash.send}
          onMoved={(entry) => {
            if (picked) {
              select(null)
              focusMap()
            }
            trash.moved(entry, span.visit ? "Visit moved to trash" : "Time span moved to trash")
          }}
          onClose={() => setSpan(null)}
        />
      )}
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
