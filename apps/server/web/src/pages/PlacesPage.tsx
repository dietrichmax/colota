/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useMemo, useState } from "react"
import { LazyPlaceMap } from "../components/features/map/LazyPlaceMap.tsx"
import { PlaceList } from "../components/features/places/PlaceList.tsx"
import { PlacesStatus } from "../components/features/places/PlacesStatus.tsx"
import { PlacesTitle } from "../components/features/places/PlacesTitle.tsx"
import { countingText, countText } from "../components/features/places/placeText.ts"
import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"
import { Choices } from "../components/ui/Choices.tsx"
import { Sheet } from "../components/ui/Sheet.tsx"
import { type SheetPosition, underSheet } from "../components/ui/sheetPosition.ts"
import type { HistoryStays } from "../hooks/useHistoryStays.ts"
import { useMediaQuery } from "../hooks/useMediaQuery.ts"
import { usePlaces } from "../hooks/usePlaces.ts"
import { findPlaces, type PlaceSort, placeRows } from "../places/placeRows.ts"
import { visitsOf } from "../places/visits.ts"
import { today } from "../utils/dates.ts"

const SORTS: { value: PlaceSort; label: string }[] = [
  { value: "visits", label: "Most visited" },
  { value: "recent", label: "Recent" },
  { value: "name", label: "A–Z" }
]

type Props = {
  recoveryKey: Uint8Array
  stays: HistoryStays
  accountMenu: ReactNode
  onRetry: () => void
  onOpen: (placeId: string) => void
  onOpenHistory: () => void
  /** Opens the map layers in Settings, for an admin. */
  onManageLayers?: () => void
}

/** The places the user named, by their visits or by name, beside a map of them all or of those a search found. */
export function PlacesPage({ recoveryKey, stays, accountMenu, onRetry, onOpen, onOpenHistory, onManageLayers }: Props) {
  const { places, failed } = usePlaces(recoveryKey)
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<PlaceSort>("visits")
  const [pointed, setPointed] = useState<string | null>(null)
  const phone = useMediaQuery("(max-width: 700px)")
  const [sheet, setSheet] = useState<SheetPosition>("half")
  const over = phone ? sheet : undefined

  const visits = useMemo(
    () => (places && stays.kind === "read" ? visitsOf(stays.stays, places) : null),
    [places, stays]
  )
  const searched = query.trim() !== ""
  const found = useMemo(() => places && findPlaces(places, query), [places, query])
  const rows = useMemo(() => found && placeRows(found, visits, sort), [found, visits, sort])
  const marked = pointed ?? (searched && found?.length === 1 ? found[0].id : null)

  const choices = rows && (
    <div className="panel-choices" data-grip>
      {searched ? (
        <p className="side-note" role="status">
          {rows.length ? countText(rows.length) : `No place matches “${query.trim()}”.`}
        </p>
      ) : (
        <Choices label="Order of the places" options={SORTS} value={sort} onPick={setSort} />
      )}
    </div>
  )
  const title = (
    <PlacesTitle
      count={places?.length ?? 0}
      accountMenu={accountMenu}
      query={query}
      onQuery={setQuery}
      // A phone's keyboard covers half a sheet.
      onSearching={(searching) => setSheet(searching ? "up" : "half")}
    >
      {!phone && places?.length !== 0 && choices}
    </PlacesTitle>
  )
  const status = <PlacesStatus failed={failed} stays={stays} onRetry={onRetry} />

  if (failed || places?.length === 0)
    return (
      <>
        {title}
        {status}
        {!failed && (
          <Card>
            <h2>No places yet</h2>
            <p className="card-text">To add a place, pick a stay in History and choose Name this place.</p>
            <div className="actions">
              <Button onClick={onOpenHistory}>Open History</Button>
            </div>
          </Card>
        )}
      </>
    )
  return (
    <div className="workspace">
      <div className="workspace-panel">
        {title}
        <Sheet position={sheet} onMove={setSheet}>
          {phone && choices}
          {status}
          {rows && (stays.kind === "idle" || stays.kind === "reading") && (
            <p className="side-note" aria-live="polite">
              {countingText(stays.kind === "reading" ? stays.progress : null)}
            </p>
          )}
          {rows ? (
            <PlaceList rows={rows} today={today()} onOpen={onOpen} marked={marked} onMark={setPointed} />
          ) : (
            <p className="side-note">Loading your places…</p>
          )}
        </Sheet>
      </div>
      <section className="workspace-map" aria-label="Map of your places" {...underSheet(over)}>
        {places ? (
          <LazyPlaceMap
            places={found!}
            label="Map of your places"
            interactive
            sheet={over}
            marked={marked}
            onMark={setPointed}
            onOpen={onOpen}
            onManageLayers={onManageLayers}
          />
        ) : (
          <div className="place-map-canvas" />
        )}
      </section>
    </div>
  )
}
