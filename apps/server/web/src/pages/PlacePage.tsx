/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { lazy, type MouseEvent, type ReactNode, Suspense, useEffect, useMemo, useState } from "react"
import { NamePlaceDialog } from "../components/features/places/NamePlaceDialog.tsx"
import { SamePlaceCard } from "../components/features/places/SamePlaceCard.tsx"
import { PlacesStatus } from "../components/features/places/PlacesStatus.tsx"
import {
  countingText,
  deleteText,
  namedOn,
  placeStats,
  saveProblem,
  visitText
} from "../components/features/places/placeText.ts"
import { BackLink } from "../components/ui/BackLink.tsx"
import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"
import { ConfirmDialog } from "../components/ui/ConfirmDialog.tsx"
import { ErrorBoundary } from "../components/ui/ErrorBoundary.tsx"
import { ChevronRightIcon, RenameIcon, TrashIcon } from "../components/ui/icons.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import type { HistoryStays } from "../hooks/useHistoryStays.ts"
import { useMounted } from "../hooks/useMounted.ts"
import { usePlaces } from "../hooks/usePlaces.ts"
import { withoutPlace, withPlace } from "../../../../../packages/shared/src/places.ts"
import { samePlaceAs } from "../places/mergePlaces.ts"
import { type HistoryStay, visitsOf } from "../places/visits.ts"
import { today } from "../utils/dates.ts"
import "../components/features/map/PlaceMapFrame.css"
import "./PlacesPage.css"
import "./detail.css"
import "./PlacePage.css"

const PlaceMap = lazy(() =>
  import("../components/features/map/PlaceMap.tsx").then(({ PlaceMap }) => ({ default: PlaceMap }))
)

const PAGE = 20

type Props = {
  placeId: string
  recoveryKey: Uint8Array
  stays: HistoryStays
  accountMenu: ReactNode
  onRetry: () => void
  backLabel: string
  onBack: () => void
  onOpenVisit: (visit: HistoryStay) => void
}

/** One named place: its numbers, its visits newest first and its circle, with Rename and Delete, and Merge for a place it overlaps. */
export function PlacePage({
  placeId,
  recoveryKey,
  stays,
  accountMenu,
  onRetry,
  backLabel,
  onBack,
  onOpenVisit
}: Props) {
  const { places, list, failed, change } = usePlaces(recoveryKey)
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null)
  const [shown, setShown] = useState(PAGE)
  const [answered, setAnswered] = useState(0)
  // A delete that ends after the page was left doesn't pull the user back to the list.
  const here = useMounted()

  // The button that was pressed goes with the card once two places are merged or kept apart.
  useEffect(() => {
    if (answered && document.activeElement === document.body) document.getElementById("place-location")?.focus()
  }, [answered])

  const place = places?.find((place) => place.id === placeId) ?? null
  const byPlace = useMemo(
    () => (places && stays.kind === "read" ? visitsOf(stays.stays, places) : null),
    [places, stays]
  )
  const visits = byPlace && (byPlace.get(placeId) ?? [])
  const same = place && list && samePlaceAs(place, list)
  const now = today()
  const stats = visits && placeStats(visits, now)
  const open = (visit: HistoryStay) => (event: MouseEvent) => {
    event.preventDefault()
    onOpenVisit(visit)
  }

  return (
    <>
      <div className="detail-head">
        <BackLink label={backLabel} onClick={onBack} />
        <div className="detail-title place-title">
          <PageHeading title={place?.name ?? "Place"} subtitle={place ? namedOn(place) : undefined} />
          {place && (
            <div className="place-actions">
              <Button variant="secondary" aria-haspopup="dialog" onClick={() => setDialog("rename")}>
                <RenameIcon />
                Rename
              </Button>
              <Button variant="plain" aria-haspopup="dialog" onClick={() => setDialog("delete")}>
                <TrashIcon />
                Delete
              </Button>
            </div>
          )}
          {accountMenu}
        </div>
      </div>
      <PlacesStatus failed={failed} stays={stays} onRetry={onRetry} />
      {!place && !failed && (
        <p className="place-note">{places ? "This place doesn't exist anymore." : "Loading the place…"}</p>
      )}
      {place && (
        <div className="detail">
          <div className="detail-main place-main">
            {(stays.kind === "idle" || stays.kind === "reading") && (
              <p className="place-note" aria-live="polite">
                {countingText(stays.kind === "reading" ? stays.progress : null)}
              </p>
            )}
            {stats && (
              <ul className="place-stats" aria-label="This place in numbers">
                {stats.map(({ value, label }) => (
                  <li key={label}>
                    <strong>{value}</strong>
                    <span>{label}</span>
                  </li>
                ))}
              </ul>
            )}
            {visits && (
              <>
                <h2 className="place-visits-title">Visits</h2>
                <p className="place-note">
                  {visits.length
                    ? "Times are estimates. Gaps in a day's recording count as time here, and a stay over midnight counts as one visit per day."
                    : `No stay in your history is within ${place.radius} m of this place.`}
                </p>
                {visits.length > 0 && (
                  <Card aria-label="Visits, newest first">
                    <ol className="place-visits">
                      {visits.slice(0, shown).map((visit) => {
                        const { day, time, length, from } = visitText(visit, places!, now)
                        return (
                          <li key={visit.start}>
                            <a href="#history" onClick={open(visit)}>
                              {day}
                            </a>
                            <span>{time}</span>
                            <span>{length}</span>
                            <span>{from}</span>
                            <ChevronRightIcon />
                          </li>
                        )
                      })}
                    </ol>
                    {visits.length > shown && (
                      <Button variant="plain" onClick={() => setShown((count) => count + PAGE)}>
                        Show {Math.min(PAGE, visits.length - shown)} more
                      </Button>
                    )}
                  </Card>
                )}
              </>
            )}
          </div>
          <div className="detail-side place-side">
            <Card aria-label="Location" id="place-location" tabIndex={-1}>
              <ErrorBoundary fallback={null}>
                <Suspense fallback={<div className="place-map-canvas" />}>
                  <PlaceMap
                    places={[{ latitude: place.latitude, longitude: place.longitude, radius: place.radius }]}
                    label={`Map of ${place.name} with a circle of ${place.radius} m`}
                  />
                </Suspense>
              </ErrorBoundary>
              <p className="place-note place-radius">Counts as a visit within {place.radius} m</p>
            </Card>
            {same && list && (
              <SamePlaceCard
                key={same.other.id}
                place={place}
                other={same.other}
                distance={same.distance}
                list={list}
                stays={stays.kind === "read" ? stays.stays : null}
                visits={byPlace}
                change={change}
                onDone={() => setAnswered((count) => count + 1)}
              />
            )}
          </div>
        </div>
      )}
      {place && dialog === "rename" && (
        <NamePlaceDialog
          at={place}
          place={place}
          onSave={(renamed) => change((list) => withPlace(list, renamed))}
          onClose={() => setDialog(null)}
        />
      )}
      {place && dialog === "delete" && (
        <ConfirmDialog
          title={`Delete ${place.name}?`}
          confirm="Delete"
          busy="Deleting…"
          danger
          onConfirm={async () => {
            await change((list) => withoutPlace(list, placeId))
            if (here.current) onBack()
          }}
          problem={(failure) => saveProblem(failure, "Deleting", "deleted")}
          onClose={() => setDialog(null)}
        >
          <p className="card-text">{deleteText(visits?.length ?? null)}</p>
        </ConfirmDialog>
      )}
    </>
  )
}
