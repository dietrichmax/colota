/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useMemo, useState } from "react"
import { LazyPlaceMap } from "../components/features/map/LazyPlaceMap.tsx"
import { PlacesStatus } from "../components/features/places/PlacesStatus.tsx"
import { PlacesTitle, PlaceSearch } from "../components/features/places/PlacesTitle.tsx"
import { PlaceTable } from "../components/features/places/PlaceTable.tsx"
import { countingText, countText } from "../components/features/places/placeText.ts"
import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"
import { Sheet } from "../components/ui/Sheet.tsx"
import { type SheetPosition, underSheet } from "../components/ui/sheetPosition.ts"
import type { HistoryStays } from "../hooks/useHistoryStays.ts"
import { useMediaQuery } from "../hooks/useMediaQuery.ts"
import { usePlaces } from "../hooks/usePlaces.ts"
import { BY_NAME, nextSort, placeRows } from "../places/placeRows.ts"
import { visitsOf } from "../places/visits.ts"
import { today } from "../utils/dates.ts"
import "./PlacesPage.css"

type Props = {
  recoveryKey: Uint8Array
  stays: HistoryStays
  accountMenu: ReactNode
  onRetry: () => void
  onOpen: (placeId: string) => void
  onOpenHistory: () => void
}

const visitsText = (stays: HistoryStays) =>
  stays.kind === "reading"
    ? countingText(stays.progress)
    : stays.kind === "read"
      ? "visits count your whole history"
      : null

/** The places the user named, searchable and sortable, beside a map of them all. */
export function PlacesPage({ recoveryKey, stays, accountMenu, onRetry, onOpen, onOpenHistory }: Props) {
  const { places, failed } = usePlaces(recoveryKey)
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState(BY_NAME)
  const [marked, setMarked] = useState<string | null>(null)
  const phone = useMediaQuery("(max-width: 700px)")
  const [sheet, setSheet] = useState<SheetPosition>("half")
  const over = phone ? sheet : undefined

  const visits = useMemo(
    () => (places && stays.kind === "read" ? visitsOf(stays.stays, places) : null),
    [places, stays]
  )
  const rows = useMemo(() => places && placeRows(places, visits, query, sort), [places, visits, query, sort])

  const visitsNote = visitsText(stays)
  const title = (
    <PlacesTitle
      count={places?.length ?? 0}
      visitsNote={visitsNote}
      accountMenu={accountMenu}
      query={query}
      onQuery={setQuery}
      // A phone's keyboard covers half a sheet.
      onSearching={(searching) => setSheet(searching ? "up" : "half")}
    />
  )
  const status = <PlacesStatus failed={failed} stays={stays} onRetry={onRetry} />
  const head = (
    <>
      {title}
      {status}
    </>
  )

  if (failed) return head
  if (places?.length === 0)
    return (
      <>
        {head}
        <Card>
          <h2>No places yet</h2>
          <p className="card-text">To add a place, pick a stay in History and choose Name this place.</p>
          <div className="actions">
            <Button onClick={onOpenHistory}>Open History</Button>
          </div>
        </Card>
      </>
    )
  return (
    <div className="workspace">
      <div className="workspace-panel places-panel">
        {title}
        <Sheet position={sheet} onMove={setSheet}>
          {phone && rows && (
            <p className="place-note places-visits" role="status" data-grip>
              {(!query && visitsNote) || countText(rows.length)}
            </p>
          )}
          {status}
          {rows ? (
            <Card aria-label="Your places">
              {!phone && <PlaceSearch query={query} onQuery={setQuery} />}
              {rows.length ? (
                <PlaceTable
                  rows={rows}
                  sort={sort}
                  today={today()}
                  onSort={(key) => setSort((sort) => nextSort(sort, key))}
                  onOpen={onOpen}
                  marked={marked}
                  onMark={setMarked}
                />
              ) : (
                <p className="card-text">No place matches “{query.trim()}”.</p>
              )}
              <p className="place-note places-hint">
                To add a place, pick a stay in <a href="#history">History</a> and choose Name this place.
              </p>
            </Card>
          ) : (
            <p className="place-note">Loading your places…</p>
          )}
        </Sheet>
      </div>
      <section className="workspace-map" aria-label="Map of your places" {...underSheet(over)}>
        {places ? (
          <LazyPlaceMap
            places={places}
            label="Map of your places"
            interactive
            sheet={over}
            marked={marked}
            onMark={setMarked}
            onOpen={onOpen}
          />
        ) : (
          <div className="place-map-canvas" />
        )}
      </section>
    </div>
  )
}
