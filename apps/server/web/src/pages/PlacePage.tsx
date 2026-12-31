/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { HistoryRow } from "../components/features/history/HistoryRow.tsx"
import { LazyPlaceMap } from "../components/features/map/LazyPlaceMap.tsx"
import { AddPhotosDialog } from "../components/features/photos/AddPhotosDialog.tsx"
import { AllPlacePhotos } from "../components/features/photos/AllPlacePhotos.tsx"
import { PhotoDialog } from "../components/features/photos/PhotoDialog.tsx"
import { countText } from "../components/features/photos/photoText.ts"
import { PlacePhotos } from "../components/features/photos/PlacePhotos.tsx"
import { NamePlaceDialog } from "../components/features/places/NamePlaceDialog.tsx"
import { PlacesStatus } from "../components/features/places/PlacesStatus.tsx"
import {
  countingText,
  deleteText,
  namedOn,
  placeStats,
  saveProblem,
  visitText
} from "../components/features/places/placeText.ts"
import { SamePlaceCard } from "../components/features/places/SamePlaceCard.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ConfirmDialog } from "../components/ui/ConfirmDialog.tsx"
import { DetailHead } from "../components/ui/DetailHead.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { IconButton } from "../components/ui/IconButton.tsx"
import { RenameIcon, TrashIcon } from "../components/ui/icons.tsx"
import { Rows } from "../components/ui/Rows.tsx"
import { Snackbar } from "../components/ui/Snackbar.tsx"
import { Stats } from "../components/ui/Stats.tsx"
import type { HistoryStays } from "../hooks/useHistoryStays.ts"
import { useMediaQuery } from "../hooks/useMediaQuery.ts"
import { useMounted } from "../hooks/useMounted.ts"
import { usePlacePhotos } from "../hooks/usePlacePhotos.ts"
import { usePlaces } from "../hooks/usePlaces.ts"
import type { EditNote } from "../hooks/useTripEdits.ts"
import { withoutPlace, withPlace } from "../../../../../packages/shared/src/places.ts"
import { type PhotoChoices, withPhotosMerged, withPlacePhotos } from "../photos/photoChoices.ts"
import { merged, samePlaceAs } from "../places/mergePlaces.ts"
import { type Visit, visitsOf } from "../places/visits.ts"
import { today } from "../utils/dates.ts"

/** How many visits show before "All 24" is pressed. */
const FIRST = 5

type Props = {
  placeId: string
  recoveryKey: Uint8Array
  stays: HistoryStays
  accountMenu: ReactNode
  onRetry: () => void
  backLabel: string
  onBack: () => void
  onOpenVisit: (visit: Visit) => void
  /** Whether all photos of the place are open, in place of the map or on a phone of the page. */
  photosOpen: boolean
  onPhotos: (open: boolean) => void
  /** Opens the map layers in Settings, for an admin. */
  onManageLayers?: () => void
}

/** One named place: its numbers and its visits, newest first, beside a map of its circle, with Edit and Delete, and Merge for a place it overlaps. Its photos from Immich show between the two. */
export function PlacePage({
  placeId,
  recoveryKey,
  stays,
  accountMenu,
  onRetry,
  backLabel,
  onBack,
  onOpenVisit,
  photosOpen,
  onPhotos,
  onManageLayers
}: Props) {
  const { places, list, failed, change } = usePlaces(recoveryKey)
  const [dialog, setDialog] = useState<"edit" | "delete" | "photos" | null>(null)
  const [all, setAll] = useState(false)
  const [answered, setAnswered] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  // A delete that ends after the page was left doesn't pull the user back to the list.
  const here = useMounted()

  // The button that was pressed goes with the card once two places are merged or kept apart.
  useEffect(() => {
    if (answered && document.activeElement === document.body) heading.current?.focus()
  }, [answered])

  const place = places?.find((place) => place.id === placeId) ?? null
  const byPlace = useMemo(
    () => (places && stays.kind === "read" ? visitsOf(stays.stays, places) : null),
    [places, stays]
  )
  const visits = byPlace && (byPlace.get(placeId) ?? [])
  const phone = useMediaQuery("(max-width: 700px)")
  const [note, setNote] = useState<EditNote | null>(null)
  const closeNote = useCallback(() => setNote(null), [])
  const photos = usePlacePhotos(recoveryKey, place, places, visits, setNote)
  const { source } = photos
  const [opened, setOpened] = useState<number | null>(null)
  const showAll = photosOpen && source && (photos.photos.length > 0 || !photos.complete)
  const allHeading = useRef<HTMLHeadingElement>(null)
  const photosTitle = photos.complete ? countText(photos.photos.length) : "Photos"
  const same = place && list && samePlaceAs(place, list)
  const now = today()
  const stats = visits && placeStats(visits)

  useEffect(() => {
    if (showAll && phone) scrollTo(0, 0)
    ;(showAll && !phone ? allHeading : heading).current?.focus()
    // Only opening and closing the photos moves the focus, not a window that got narrower.
  }, [Boolean(showAll)])

  const changePhotos = (edit: (list: PhotoChoices) => PhotoChoices) =>
    photos.change(edit).catch((cause) => {
      // The dialogs' own texts for a full or unreadable list are about the places.
      throw new Error("The photo choices weren't stored", { cause })
    })

  const addPhotos = () => setDialog("photos")
  const addButton = photos.ready && (
    <Button variant="plain" aria-haspopup="dialog" onClick={addPhotos}>
      Add photos
    </Button>
  )

  const photosFailed = photos.failed && <ErrorMessage onRetry={photos.retry}>Photos couldn't be loaded.</ErrorMessage>
  const allPhotos = showAll && (
    <AllPlacePhotos
      groups={photos.groups}
      source={source}
      reading={photos.reading}
      onOlder={photos.complete || photos.failed ? undefined : photos.older}
      onOpen={(photo) => setOpened(photos.photos.indexOf(photo))}
    >
      {!phone && (
        <div className="all-photos-head">
          <h2 ref={allHeading} tabIndex={-1}>
            {photosTitle}
          </h2>
          {addButton}
        </div>
      )}
    </AllPlacePhotos>
  )
  const overlays = (
    <>
      {source && opened !== null && photos.photos.length > 0 && (
        <PhotoDialog
          entryOf={(photo) => photos.groups.find((group) => group.photos.includes(photo))!.visit!}
          photos={photos.photos}
          first={opened}
          source={source}
          onHide={photos.hide}
          onClose={() => setOpened(null)}
        />
      )}
      {place && visits && source && photos.ready && dialog === "photos" && (
        <AddPhotosDialog
          recoveryKey={recoveryKey}
          place={place}
          visits={visits}
          source={source}
          photos={photos}
          onUploaded={(message) => setNote({ key: `upload-${Date.now()}`, message })}
          onClose={() => setDialog(null)}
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

  if (allPhotos && phone) {
    return (
      <>
        <div className="workspace detail">
          <div className="workspace-panel">
            <DetailHead
              ref={heading}
              back={place?.name ?? "the place"}
              onBack={() => onPhotos(false)}
              title={photosTitle}
            >
              {addButton}
              {accountMenu}
            </DetailHead>
            {photosFailed}
            {allPhotos}
          </div>
        </div>
        {overlays}
      </>
    )
  }

  return (
    <>
      <div className="workspace detail">
        <div className="workspace-panel">
          <DetailHead
            ref={heading}
            back={allPhotos ? "the map" : backLabel}
            onBack={allPhotos ? () => onPhotos(false) : onBack}
            title={place?.name ?? "Place"}
          >
            {place && (
              <>
                <IconButton label="Edit" title="Edit" aria-haspopup="dialog" onClick={() => setDialog("edit")}>
                  <RenameIcon />
                </IconButton>
                <IconButton label="Delete" title="Delete" aria-haspopup="dialog" onClick={() => setDialog("delete")}>
                  <TrashIcon />
                </IconButton>
              </>
            )}
            {accountMenu}
          </DetailHead>
          {place && <p className="side-note detail-line">{namedOn(place)}</p>}
          <PlacesStatus failed={failed} stays={stays} onRetry={onRetry} />
          {!place && !failed && (
            <p className="side-note">{places ? "This place doesn't exist anymore." : "Loading the place…"}</p>
          )}
          {place && (stays.kind === "idle" || stays.kind === "reading") && (
            <p className="side-note" aria-live="polite">
              {countingText(stays.kind === "reading" ? stays.progress : null)}
            </p>
          )}
          {place && stats && <Stats stats={stats} />}
          {photosFailed}
          {source && photos.ready && (
            <PlacePhotos
              photos={photos.photos}
              source={source}
              complete={photos.complete}
              reading={photos.reading}
              onOpen={setOpened}
              onAll={() => onPhotos(true)}
              onAdd={addPhotos}
            />
          )}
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
              onMerge={async () => {
                await changePhotos((list) => withPhotosMerged(list, placeId, same.other.id))
                await change((list) => merged(list, placeId, same.other.id))
              }}
              onDone={() => setAnswered((count) => count + 1)}
            />
          )}
          {place && visits && (
            <Rows
              titled
              label="Visits"
              action={
                visits.length > FIRST && (
                  <Button variant="plain" aria-expanded={all} onClick={() => setAll(!all)}>
                    {all ? "Show fewer" : `All ${visits.length.toLocaleString()}`}
                  </Button>
                )
              }
              footer={
                visits.length
                  ? "Times are estimates. Gaps in a day's recording count as time here, and a stay over midnight counts as one visit per day."
                  : `No stay in your history is within ${place.radius} m of this place.`
              }
            >
              {visits.length > 0 && (
                <ol className="history-rows" aria-label="Visits, newest first">
                  {(all ? visits : visits.slice(0, FIRST)).map((visit) => {
                    const { day, sub, length } = visitText(visit, now)
                    return (
                      <HistoryRow key={visit.start} onPress={() => onOpenVisit(visit)}>
                        <span className="history-row-text">
                          <span>{day}</span>
                          <span>{sub}</span>
                        </span>
                        <span className="history-row-end">{length}</span>
                      </HistoryRow>
                    )
                  })}
                </ol>
              )}
            </Rows>
          )}
        </div>
        {allPhotos && (
          <section className="workspace-map" aria-label="Photos">
            {allPhotos}
          </section>
        )}
        {place && !allPhotos && (
          <section className="workspace-map" aria-label="Location">
            <LazyPlaceMap
              places={[{ id: place.id, latitude: place.latitude, longitude: place.longitude, radius: place.radius }]}
              label={`Map of ${place.name} with a circle of ${place.radius} m`}
              interactive
              marked={place.id}
              onManageLayers={onManageLayers}
            />
          </section>
        )}
      </div>
      {place && dialog === "edit" && (
        <NamePlaceDialog
          at={place}
          place={place}
          photos={source ? photos.on : undefined}
          onSave={async (edited, on) => {
            if (on !== undefined) await changePhotos((list) => withPlacePhotos(list, placeId, on))
            await change((list) => withPlace(list, edited))
          }}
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
      {overlays}
    </>
  )
}
