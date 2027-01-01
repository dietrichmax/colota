/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { rangeText, today } from "../utils/dates.ts"
import { DayPicker } from "../components/features/history/DayPicker.tsx"
import { DayStatus } from "../components/features/history/DayStatus.tsx"
import { DaySummary } from "../components/features/history/DaySummary.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { Sheet } from "../components/ui/Sheet.tsx"
import { type SheetPosition, underSheet } from "../components/ui/sheetPosition.ts"
import { DayMenu } from "../components/features/history/DayMenu.tsx"
import { ExportButton } from "../components/features/history/ExportButton.tsx"
import { Snackbar } from "../components/ui/Snackbar.tsx"
import { SpanSwitch } from "../components/features/history/SpanSwitch.tsx"
import { RangeSummary } from "../components/features/history/RangeSummary.tsx"
import { EntryActions, type EntryActionProps } from "../components/features/history/EntryActions.tsx"
import { DayLabel, EntryLabel } from "../components/features/history/MapLabel.tsx"
import { EntryPhotos } from "../components/features/photos/EntryPhotos.tsx"
import { SilentPhone } from "../components/features/devices/SilentPhone.tsx"
import { TimeSpanDialog } from "../components/features/history/TimeSpanDialog.tsx"
import { UnreadableNote } from "../components/features/history/UnreadableNote.tsx"
import { LazyDayMap } from "../components/features/map/LazyDayMap.tsx"
import { NamePlaceDialog } from "../components/features/places/NamePlaceDialog.tsx"
import { useDay } from "../hooks/useDay.ts"
import { useDayPhotos } from "../hooks/useDayPhotos.ts"
import { useMediaQuery } from "../hooks/useMediaQuery.ts"
import { usePlaces } from "../hooks/usePlaces.ts"
import { useSilentPhone } from "../hooks/useSilentPhone.ts"
import { useTrash } from "../hooks/useTrash.ts"
import { type EditNote, storeWithUndo, useTripEdits } from "../hooks/useTripEdits.ts"
import { countOf } from "../history/points.ts"
import { type TimeSpan, visitSpan, WHOLE_DAY } from "../history/timeSpan.ts"
import { mergeTrips } from "../history/tripEditing.ts"
import { type NamedPlace, newPlaceTakes, withPlace } from "../../../../../packages/shared/src/places.ts"
import { anchorOf, type DateRange, holds, rangeAround, type Span, spanRange } from "../history/range.ts"
import { rangeDaysOf } from "../history/rangeDays.ts"
import { type Entry, indexAt, type Stay, startTime, timelineOf, type TripEntry } from "../history/timeline.ts"
import { placeAt } from "../../../../../packages/shared/src/stays.ts"
import { photosByEntry } from "../photos/photosByEntry.ts"
import { routeHash } from "../utils/route.ts"
import "../components/ui/PanelHead.css"

/**
 * The open days, the start time of the selected entry on a single day and the selected day of a range, which outlive
 * the key; they hold no point.
 */
export type DayPlace = DateRange & { selected: number | null; day: string | null }

const NO_ENTRIES: Entry[] = []

const focusPicked = () => document.getElementById("picked-row")?.focus()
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
  const phone = useMediaQuery("(max-width: 700px)")
  const [sheet, setSheet] = useState<SheetPosition>("half")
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
  const silentPhone = useSilentPhone(recoveryKey, range)
  const [naming, setNaming] = useState<Stay | null>(null)

  useEffect(() => {
    if (naming || !savedPlace.current) return
    savedPlace.current = false
    // The button that opened the dialog can give way to another once the place is saved.
    if (document.activeElement === document.body) focusPicked()
  }, [naming])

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
  // Asked for once the day shows, so the history never waits for Immich.
  const photos = useDayPhotos(recoveryKey, single && found ? from : null, setNote)
  const entryPhotos = useMemo(
    () => photosByEntry(timeline.entries, places ?? NO_PLACES, photos.data?.photos ?? [], photos.choices),
    [timeline, places, photos.data, photos.choices]
  )
  const shown = indexAt(timeline.entries, selected)
  const picked = shown === null ? null : timeline.entries[shown]
  const pickedStay = picked?.kind === "stay" ? picked : null
  const pickedPlace = pickedStay && places ? placeAt(pickedStay, places) : null
  const before = pickedStay ? timeline.entries[shown! - 1] : undefined
  const after = pickedStay ? timeline.entries[shown! + 1] : undefined
  const around = before?.kind === "trip" && after?.kind === "trip" ? ([before, after] as const) : null
  const shownDay = days?.days.findIndex((day) => day.date === place.day) ?? -1
  const unavailableText = found ? "Your trips are still in the list." : undefined
  const listed = found !== null || state.kind === "loading"
  const position = listed ? sheet : null
  const over = phone ? position : undefined

  const pick = (next: DateRange) => onPlace({ ...next, selected: null, day: null })
  const openDay = (date: string) => pick({ from: date, to: date })
  const switchSpan = (span: Span) => pick(spanRange(span, anchorOf(range, now, place.day)))
  // Half open, a phone's sheet shows a pick both in its row and on the map.
  function select(entry: number | null) {
    onPlace({ ...place, selected: entry === null ? null : startTime(timeline.entries[entry]) })
    if (entry !== null) setSheet("half")
  }
  function selectDay(date: string | null) {
    onPlace({ ...place, day: date })
    if (date !== null) setSheet("half")
  }
  const focusTitle = () => document.getElementById("day-title")?.focus({ preventScroll: true })
  function focusMap() {
    const map = document.querySelector<HTMLElement>(".day-map-canvas:not([inert]) canvas")
    if (map) map.focus()
    else focusTitle()
  }
  /** Joins the trips on both sides of the picked stop and picks the trip they make. */
  async function merge([earlier, later]: readonly [TripEntry, TripEntry]) {
    if (tripEdits.storing) return
    const change = mergeTrips(timeline.track, earlier.trip, later.trip, timeline.edits)
    if (!(await storeWithUndo(tripEdits.store, change, "Trips merged", setNote)) || shownPlace.current !== place) return
    onPlace({ ...place, selected: earlier.trip.startTime })
    // The button goes with the stop, so the focus moves to the trip that took its place.
    requestAnimationFrame(focusPicked)
  }
  // The button that opens other dates leaves with the old ones, so the focus moves to the dates.
  const focusDates = () => document.getElementById("day-picker-date")?.focus()
  function openPickedDay() {
    openDay(place.day!)
    focusDates()
  }
  function openToday() {
    pick(rangeAround(range, now))
    focusDates()
  }
  const letGo = () => onPlace({ ...place, selected: null, day: null })
  useEffect(() => {
    if (!picked && shownDay < 0) return
    function letGoOnEscape(event: KeyboardEvent) {
      const target = event.target as Element
      // A dialog's button that is disabled while it saves leaves the focus on the page behind it.
      if (event.key !== "Escape" || target.closest("dialog") || document.querySelector("dialog[open]")) return
      // What holds the focus can go with the pick.
      if (target.closest(".history-row")) focusPicked()
      else if (target.closest(".workspace-map")) focusMap()
      letGo()
    }
    document.addEventListener("keydown", letGoOnEscape)
    return () => document.removeEventListener("keydown", letGoOnEscape)
  })
  const actions: EntryActionProps | null = picked && {
    entry: picked,
    onName: places && pickedStay && newPlaceTakes(pickedStay, pickedPlace) ? setNaming : undefined,
    onMerge: around && tripEdits.ready ? () => merge(around) : undefined,
    details:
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
          : undefined,
    onTrash: pickedStay ? () => setSpan(visitSpan(pickedStay, before, after)) : undefined
  }

  // Over the map on a phone, where the list has no room for it.
  const message = state.kind !== "points" && state.kind !== "loading" && (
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
  )

  return (
    <>
      <div className="workspace">
        <div className="workspace-panel">
          <div className="panel-head">
            <DayPicker range={named} today={now} onChange={pick} onSpan={phone ? switchSpan : undefined} />
            <div className="panel-actions">
              {!phone && <ExportButton trips={trips} range={range} today={now} />}
              <DayMenu
                range={range}
                today={now}
                points={found ? countOf(found.points) : 0}
                trips={phone ? trips : undefined}
                send={trash.send}
                onMoved={(entry) => trash.moved(entry, single ? "Day moved to trash" : "Days moved to trash")}
                onTimeSpan={() => setSpan(WHOLE_DAY)}
              />
              {accountMenu}
            </div>
            {!phone && (
              <div className="panel-choices">
                <SpanSwitch range={range} onPick={switchSpan} />
                {!holds(range, now) && (
                  <Button variant="plain" onClick={openToday}>
                    Today
                  </Button>
                )}
              </div>
            )}
          </div>
          <p className="visually-hidden" role="status">
            {state.kind === "loading" ? `Loading ${rangeText(range, now)}` : ""}
          </p>
          <Sheet position={position} onMove={setSheet}>
            {silentPhone && <SilentPhone phone={silentPhone} />}
            <UnreadableNote count={unreadable} single={single} />
            {tripEdits.failed && (
              <ErrorMessage>Your trip edits couldn't be read, so the trips show as they were recorded.</ErrorMessage>
            )}
            {photos.failed && <ErrorMessage onRetry={photos.reload}>Photos couldn't be loaded.</ErrorMessage>}
            {listed &&
              (single ? (
                <DaySummary
                  timeline={found && timeline}
                  selected={shown}
                  onSelect={select}
                  actions={actions && <EntryActions {...actions} />}
                  below={(entry) => {
                    const taken = entryPhotos.get(entry)
                    return (
                      taken && (
                        // The rows' own keys are indexes, which shift when trips are merged.
                        <EntryPhotos
                          key={startTime(entry)}
                          entry={entry}
                          photos={taken}
                          source={photos.data!.source}
                          onHide={photos.hide}
                        />
                      )
                    )
                  }}
                />
              ) : (
                <RangeSummary
                  range={range}
                  found={days}
                  selected={shownDay >= 0 ? place.day : null}
                  onSelect={selectDay}
                  onOpenDay={openPickedDay}
                  onOpenMonth={(month) => pick(spanRange("month", month))}
                />
              ))}
            {!phone && message}
          </Sheet>
        </div>
        <div className="workspace-map" {...underSheet(over)}>
          {single ? (
            <LazyDayMap
              entries={timeline.entries}
              selected={shown === null ? [] : [shown]}
              label="Map of the day"
              unavailableText={unavailableText}
              onSelect={select}
              onManageLayers={onManageLayers}
              photos={photos.data ? { byEntry: entryPhotos, source: photos.data.source, onHide: photos.hide } : null}
              spotLabel={actions && <EntryLabel {...actions} />}
              sheet={over}
            />
          ) : (
            <LazyDayMap
              entries={days?.entries ?? NO_ENTRIES}
              selected={days ? days.dayOf.flatMap((day, entry) => (day === shownDay ? [entry] : [])) : []}
              oneColor
              label="Map of these days"
              unavailableText={unavailableText}
              onSelect={(entry) => selectDay(entry === null ? null : days!.days[days!.dayOf[entry]].date)}
              onManageLayers={onManageLayers}
              spotLabel={shownDay >= 0 && <DayLabel day={days!.days[shownDay]} onOpen={openPickedDay} />}
              sheet={over}
            />
          )}
          {state.kind === "loading" && (
            <p className="day-status-loading floating" aria-hidden="true">
              Loading {rangeText(range, now)}
            </p>
          )}
          {phone && message}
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
              focusTitle()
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
