/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { type Account, readAccount, readDays, readTrash, restoreTrash, SignedOut, type TrashEntry } from "../api.ts"
import { longDate, rangeText, today } from "../utils/dates.ts"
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
import { NamePlaceDialog } from "../components/features/places/NamePlaceDialog.tsx"
import { usePlaces } from "../hooks/usePlaces.ts"
import { type NamedPlace, newPlaceTakes, withPlace } from "../../../../../packages/shared/src/places.ts"
import { pointsOf } from "../history/day.ts"
import { countOf } from "../history/points.ts"
import { type DayState, loadDay } from "../history/dayState.ts"
import { withoutTrash } from "../history/trash.ts"
import { anchorOf, type DateRange, type Span, spanRange, unitOf } from "../history/range.ts"
import { rangeDaysOf } from "../history/rangeDays.ts"
import { type Entry, indexAt, type Stay, startTime, timelineOf } from "../history/timeline.ts"
import { placeAt } from "../../../../../packages/shared/src/stays.ts"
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
  onSignedOut: () => void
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
  onSignedOut
}: Props) {
  const { from, to, preset, selected } = place
  const range = useMemo(() => ({ from, to }), [from, to])
  // The preset only names the range, so picking another one for the same dates reloads nothing.
  const named = { from, to, preset }
  const single = from === to
  const now = today()
  // Kept with the range it belongs to, so a new range never shows the last one's points for a render.
  const [loaded, setLoaded] = useState<{ range: DateRange; state: DayState } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [view, setView] = useState<DayView>("map")
  // Read once, and again on Try again, so stepping through empty days costs one read each.
  const account = useRef<Promise<Account | null> | null>(null)
  // The trash changes only from this page, which reloads it then, or from Settings, which remounts the page.
  const trash = useRef<Promise<TrashEntry[]> | null>(null)
  const focusPicked = useRef(false)
  const savedPlace = useRef(false)
  const [note, setNote] = useState<{ key: string; message: string; undo?: string } | null>(null)
  const closeNote = useCallback(() => setNote(null), [])
  const { places, change } = usePlaces(recoveryKey, onSignedOut)
  const [naming, setNaming] = useState<{ stay: Stay; place: NamedPlace | null } | null>(null)

  useEffect(() => {
    const loading = new AbortController()
    const { signal } = loading
    setLoaded(null)
    loadDay(range, today(), {
      points: async () => {
        const [day, hidden] = await Promise.all([
          pointsOf(recoveryKey, range, (from, to) => readDays(from, to, signal, unitOf(range) === "year"), signal),
          (trash.current ??= readTrash())
        ])
        const points = withoutTrash(day.points, hidden)
        return { ...day, points, trashed: countOf(day.points) - countOf(points) }
      },
      account: () => (account.current ??= readAccount())
    }).then(
      (state) => !signal.aborted && setLoaded({ range, state }),
      (error) => !signal.aborted && error instanceof SignedOut && onSignedOut()
    )
    return () => loading.abort()
  }, [recoveryKey, range, attempt, onSignedOut])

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

  const state: DayState = loaded?.range === range ? loaded.state : { kind: "loading" }
  const found = state.kind === "points" ? state.day : null
  const timeline = useMemo(
    () => timelineOf(single ? (found?.points ?? []) : [], places ?? NO_PLACES),
    [found, single, places]
  )
  const days = useMemo(
    () => (single || !found ? null : rangeDaysOf(found.points, places ?? NO_PLACES)),
    [found, single, places]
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
  const shownDay = days?.days.findIndex((day) => day.date === place.day) ?? -1
  const unreadable = found?.unreadable ?? (state.kind === "empty" ? state.unreadable : 0)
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
  function showOnMap() {
    // Under 700px the list hides the map; the move tells a screen reader where the entry went.
    focusPicked.current = view === "trips"
    setView("map")
  }
  function retry() {
    account.current = null
    trash.current = null
    setAttempt((n) => n + 1)
  }
  async function undo(id: string) {
    setNote(null)
    if (await restoreTrash(id)) return retry()
    setNote({ key: `${id}-failed`, message: "Undo didn't work. Restore it under Settings › Trash." })
  }

  return (
    <>
      <div className="day-header">
        <h1>History</h1>
        <div className="day-range">
          <DayPicker range={named} today={now} onChange={pick} />
          {single && (
            // Held empty while a day loads or has no points, so stepping days doesn't move the page.
            <p className="day-glance">{found ? daySub(timeline.distance, trips.length, timeline.moving) : "\u00a0"}</p>
          )}
          <SpanSwitch range={range} onPick={switchSpan} />
        </div>
        <div className="day-actions">
          <ExportButton trips={trips} range={range} today={now} />
          <DayMenu
            range={range}
            today={now}
            points={found?.points.length ?? 0}
            onMoved={(entry) => {
              setNote({
                key: entry.id,
                message: entry.from === entry.to ? "Day moved to trash" : "Days moved to trash",
                undo: entry.id
              })
              retry()
            }}
          />
          {accountMenu}
        </div>
      </div>
      <p className="visually-hidden" role="status">
        {state.kind === "loading" ? `Loading ${rangeText(range, now)}` : ""}
      </p>
      {unreadable > 0 && (
        <ErrorMessage>
          {unreadable === 1 ? "1 part" : `${unreadable} parts`} of your history around{" "}
          {single ? "this day" : "these days"} couldn't be opened, so some points may be missing.
        </ErrorMessage>
      )}
      {listed && (
        <DayTabs
          view={view}
          listLabel={single ? "Trips" : unitOf(range) === "year" ? "Months" : "Days"}
          onChange={setView}
        />
      )}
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
              {single ? (
                <DayMap
                  entries={timeline.entries}
                  selected={shown === null ? [] : [shown]}
                  label="Map of the day"
                  onSelect={select}
                >
                  {picked && (
                    <SelectedEntry
                      entry={picked}
                      onName={
                        places && pickedStay && newPlaceTakes(pickedStay, pickedPlace)
                          ? (stay) => setNaming({ stay, place: null })
                          : undefined
                      }
                      onRename={pickedPlace ? (stay) => setNaming({ stay, place: pickedPlace }) : undefined}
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
                >
                  {shownDay >= 0 && (
                    <SelectedDay
                      day={days!.days[shownDay]}
                      onOpen={() => {
                        openDay(place.day!)
                        // The card leaves with the range, so the focus moves to the dates, which now name the day.
                        document.getElementById("day-picker-date")?.focus()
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
        {listed &&
          (single ? (
            <DaySummary
              id="day-view-trips"
              title={longDate(from)}
              timeline={found && timeline}
              selected={shown}
              onSelect={selectInList}
            />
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
      {naming && (
        <NamePlaceDialog
          key={naming.stay.start}
          at={naming.stay}
          place={naming.place}
          onSave={async (place) => {
            await change((list) => withPlace(list, place))
            savedPlace.current = true
          }}
          onClose={() => setNaming(null)}
          onSignedOut={onSignedOut}
        />
      )}
      {note && (
        <Snackbar
          key={note.key}
          message={note.message}
          action={note.undo ? { label: "Undo", onClick: () => undo(note.undo!) } : undefined}
          onClose={closeNote}
        />
      )}
    </>
  )
}
