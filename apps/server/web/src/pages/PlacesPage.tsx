/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { lazy, type ReactNode, Suspense, useLayoutEffect, useMemo, useRef, useState } from "react"
import { PlacesStatus } from "../components/features/places/PlacesStatus.tsx"
import { PlaceTable } from "../components/features/places/PlaceTable.tsx"
import { countingText } from "../components/features/places/placeText.ts"
import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"
import { ErrorBoundary } from "../components/ui/ErrorBoundary.tsx"
import { MapTabs, type MapView } from "../components/ui/MapTabs.tsx"
import { useMediaQuery } from "../hooks/useMediaQuery.ts"
import type { HistoryStays } from "../hooks/useHistoryStays.ts"
import { usePlaces } from "../hooks/usePlaces.ts"
import { BY_NAME, matchingPlaces, nextSort, placeRows, type Sort } from "../places/placeRows.ts"
import { visitsOf } from "../places/visits.ts"
import { today } from "../utils/dates.ts"
import "../components/features/map/PlaceMapFrame.css"
import "./PlacesPage.css"

const PlaceMap = lazy(() =>
  import("../components/features/map/PlaceMap.tsx").then(({ PlaceMap }) => ({ default: PlaceMap }))
)

export type PlacesReturn = { id: string; query: string; sort: Sort; view: MapView; scroll: number }

type Props = {
  recoveryKey: Uint8Array
  stays: HistoryStays
  accountMenu: ReactNode
  onRetry: () => void
  returning: PlacesReturn | null
  onOpen: (snapshot: PlacesReturn) => void
  onOpenHistory: () => void
  onSignedOut: () => void
}

function subtitleOf(count: number, stays: HistoryStays) {
  const named = count === 1 ? "1 place you named" : `${count.toLocaleString()} places you named`
  if (stays.kind === "reading") return `${named} · ${countingText(stays.progress)}`
  return stays.kind === "read" ? `${named} · visits count your whole history` : named
}

export function PlacesPage({
  recoveryKey,
  stays,
  accountMenu,
  onRetry,
  returning,
  onOpen,
  onOpenHistory,
  onSignedOut
}: Props) {
  const { places, failed } = usePlaces(recoveryKey, onSignedOut)
  const [query, setQuery] = useState(returning?.query ?? "")
  const [sort, setSort] = useState(returning?.sort ?? BY_NAME)
  const [view, setView] = useState<MapView>(returning?.view ?? "list")
  const [selected, setSelected] = useState<string | null>(returning?.id ?? null)
  const narrow = useMediaQuery("(max-width: 1044px)")
  const restored = useRef(false)

  const visits = useMemo(
    () => (places && stays.kind === "read" ? visitsOf(stays.stays, places) : null),
    [places, stays]
  )
  const matches = useMemo(() => places && matchingPlaces(places, query), [places, query])
  const rows = useMemo(() => matches && placeRows(matches, visits, sort), [matches, visits, sort])
  const picked = matches?.find((place) => place.id === selected)
  const showMap = !narrow || view === "map"

  useLayoutEffect(() => {
    if (!returning || restored.current || !rows) return
    restored.current = true
    const target = document.getElementById(narrow && view === "map" ? "open-place" : `place-link-${returning.id}`)
    window.scrollTo(0, returning.scroll)
    if (target) {
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: "nearest" })
    } else {
      document.getElementById("place-search")?.focus()
    }
  }, [returning, rows, narrow, view])

  function open(id: string) {
    onOpen({ id, query, sort, view, scroll: window.scrollY })
  }

  function select(id: string) {
    setSelected(id)
    if (!narrow) document.getElementById(`place-link-${id}`)?.scrollIntoView({ block: "nearest" })
  }

  function switchView(next: MapView) {
    setView(next)
    if (next === "list" && picked) {
      requestAnimationFrame(() => document.getElementById(`place-link-${picked.id}`)?.focus())
    }
  }

  return (
    <>
      <div className="workspace-header">
        <h1>Places</h1>
        <p className="workspace-context place-note">
          {places?.length ? subtitleOf(places.length, stays) : !failed && !places && "Loading your places…"}
        </p>
        <div className="workspace-actions">{accountMenu}</div>
      </div>
      <PlacesStatus failed={failed} stays={stays} onRetry={onRetry} />
      {places?.length === 0 && (
        <Card>
          <h2>No places yet</h2>
          <p className="card-text">To add a place, pick a stay in History and choose Name this place.</p>
          <div className="actions">
            <Button onClick={onOpenHistory}>Open History</Button>
          </div>
        </Card>
      )}
      {rows && places?.length ? (
        <div className="places-workspace">
          {narrow && <MapTabs view={view} listLabel="List" onChange={switchView} />}
          <div className="places">
            <Card aria-label="Your places">
              <input
                id="place-search"
                className="field-input"
                type="search"
                aria-label="Search places"
                placeholder="Search places"
                value={query}
                autoComplete="off"
                onChange={(event) => {
                  setSelected(null)
                  setQuery(event.target.value)
                }}
              />
              {!rows.length && <p className="card-text">No place matches “{query.trim()}”.</p>}
              <div id="view-list" hidden={narrow && showMap}>
                {rows.length > 0 && (
                  <PlaceTable
                    rows={rows}
                    sort={sort}
                    today={today()}
                    onSort={(key) => setSort((sort) => nextSort(sort, key))}
                    selected={picked?.id}
                    onSelect={(id) => {
                      select(id)
                      if (narrow) {
                        switchView("map")
                        requestAnimationFrame(() => document.getElementById("open-place")?.focus())
                      }
                    }}
                    onOpen={open}
                  />
                )}
                <p className="place-note places-hint">
                  To add a place, pick a stay in <a href="#history">History</a> and choose Name this place. Open a place
                  to rename or delete it.
                </p>
              </div>
            </Card>
            <section
              id="view-map"
              className="places-map"
              aria-label="Map of your places"
              hidden={!showMap || !rows.length}
            >
              {showMap && matches && matches.length > 0 && (
                <>
                  {picked && (
                    <div className="place-selection">
                      <strong>{picked.name}</strong>
                      <Button id="open-place" variant="plain" onClick={() => open(picked.id)}>
                        Open place
                      </Button>
                      <Button variant="plain" onClick={() => setSelected(null)}>
                        Clear
                      </Button>
                    </div>
                  )}
                  <ErrorBoundary
                    fallback={<p className="place-note">Map unavailable. Open the list to see your places.</p>}
                  >
                    <Suspense fallback={<div className="place-map-canvas" />}>
                      <PlaceMap
                        places={matches}
                        label="Map of your places"
                        interactive
                        selected={picked?.id}
                        onSelect={select}
                      />
                    </Suspense>
                  </ErrorBoundary>
                </>
              )}
            </section>
          </div>
        </div>
      ) : null}
    </>
  )
}
