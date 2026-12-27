/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { lazy, type ReactNode, Suspense, useMemo, useState } from "react"
import { PlacesStatus } from "../components/features/places/PlacesStatus.tsx"
import { PlaceTable } from "../components/features/places/PlaceTable.tsx"
import { countingText } from "../components/features/places/placeText.ts"
import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"
import { ErrorBoundary } from "../components/ui/ErrorBoundary.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import type { HistoryStays } from "../hooks/useHistoryStays.ts"
import { usePlaces } from "../hooks/usePlaces.ts"
import { BY_NAME, nextSort, placeRows } from "../places/placeRows.ts"
import { visitsOf } from "../places/visits.ts"
import { today } from "../utils/dates.ts"
import "../components/features/map/PlaceMapFrame.css"
import "./PlacesPage.css"

const PlaceMap = lazy(() =>
  import("../components/features/map/PlaceMap.tsx").then(({ PlaceMap }) => ({ default: PlaceMap }))
)

type Props = {
  recoveryKey: Uint8Array
  stays: HistoryStays
  accountMenu: ReactNode
  onRetry: () => void
  onOpen: (placeId: string) => void
  onOpenHistory: () => void
}

function subtitleOf(count: number, stays: HistoryStays) {
  const named = count === 1 ? "1 place you named" : `${count.toLocaleString()} places you named`
  if (stays.kind === "reading") return `${named} · ${countingText(stays.progress)}`
  return stays.kind === "read" ? `${named} · visits count your whole history` : named
}

/** The places the user named, searchable and sortable, beside a map of them all. */
export function PlacesPage({ recoveryKey, stays, accountMenu, onRetry, onOpen, onOpenHistory }: Props) {
  const { places, failed } = usePlaces(recoveryKey)
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState(BY_NAME)
  const [marked, setMarked] = useState<string | null>(null)

  const visits = useMemo(
    () => (places && stays.kind === "read" ? visitsOf(stays.stays, places) : null),
    [places, stays]
  )
  const rows = useMemo(() => places && placeRows(places, visits, query, sort), [places, visits, query, sort])

  const head = (
    <>
      <div className="places-title">
        <PageHeading title="Places" subtitle={places?.length ? subtitleOf(places.length, stays) : undefined} />
        {accountMenu}
      </div>
      <PlacesStatus failed={failed} stays={stays} onRetry={onRetry} />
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
        {head}
        {rows ? (
          <Card aria-label="Your places">
            <input
              className="field-input"
              type="search"
              aria-label="Search places"
              placeholder="Search places"
              value={query}
              autoComplete="off"
              onChange={(event) => setQuery(event.target.value)}
            />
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
      </div>
      <section className="places-map workspace-map" aria-label="Map of your places">
        <ErrorBoundary fallback={null}>
          <Suspense fallback={<div className="place-map-canvas" />}>
            {places ? (
              <PlaceMap
                places={places}
                label="Map of your places"
                interactive
                marked={marked}
                onMark={setMarked}
                onOpen={onOpen}
              />
            ) : (
              <div className="place-map-canvas" />
            )}
          </Suspense>
        </ErrorBoundary>
      </section>
    </div>
  )
}
