/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useMemo } from "react"
import type { NamedPlace } from "../../../../../../../packages/shared/src/places.ts"
import type { Photo } from "../../../api/immich.ts"
import type { PlacePhotosRead } from "../../../hooks/usePlacePhotos.ts"
import type { PhotoSource } from "../../../photos/photoAccess.ts"
import { photosAroundVisits, photosOfMonth } from "../../../photos/photosToAdd.ts"
import type { Visit } from "../../../places/visits.ts"
import { today } from "../../../utils/dates.ts"
import { Button } from "../../ui/Button.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { PhotoDay } from "./PhotoDay.tsx"
import { countText, dayText, hereText, monthText, timeText } from "./photoText.ts"
import { Thumbnail } from "./Thumbnail.tsx"

type Props = {
  place: NamedPlace
  visits: Visit[]
  source: PhotoSource
  photos: PlacePhotosRead
  /** Whose photos to pick from, null for the ones around the visits. */
  month: string | null
  picked: ReadonlyMap<string, Photo>
  onPick: (photo: Photo) => void
  problem: string | null
  saving: boolean
  onAdd: () => void
  onCancel: () => void
}

/** Photos in Immich to pick for a place, by day. */
export function PickPhotos(props: Props) {
  const { place, visits, source, photos, month, picked, onPick, problem, saving, onAdd, onCancel } = props
  const { read, groups, choices } = photos
  const now = today()
  const shown = useMemo(() => new Set(groups.flatMap(({ photos }) => photos.map(({ id }) => id))), [groups])
  const sections = useMemo(() => {
    if (month) {
      const visible = (read.get(month) ?? []).filter(({ id }) => !choices.hidden.has(id))
      return photosOfMonth(visible, month).map(({ date, photos }) => ({ key: date, date, visit: null, photos }))
    }
    return photosAroundVisits(place, visits, read, (id) => choices.hidden.has(id) || shown.has(id)).map(
      ({ visit, photos }) => ({ key: `${visit.start}`, date: visit.date, visit, photos })
    )
  }, [month, read, place, visits, choices, shown])
  const reading = month ? !photos.failed && !read.has(month) : photos.reading
  return (
    <>
      <div className="add-photos-list" inert={saving}>
        {sections.map(({ key, date, visit, photos }) => (
          <PhotoDay key={key} day={dayText(date, now, visit ? "short" : "long")} detail={visit && hereText(visit)}>
            <div className="add-photos-grid">
              {photos.map((photo) => {
                const there = shown.has(photo.id)
                return (
                  <Thumbnail
                    key={photo.id}
                    photo={photo}
                    source={source}
                    label={there ? `Photo, ${timeText(photo)}, already at ${place.name}` : undefined}
                    picked={there || picked.has(photo.id)}
                    disabled={there}
                    onOpen={() => onPick(photo)}
                  />
                )
              })}
            </div>
          </PhotoDay>
        ))}
        {photos.failed && <ErrorMessage onRetry={photos.retry}>Photos couldn't be loaded.</ErrorMessage>}
        <p className="side-note" role="status">
          {reading
            ? "Loading photos…"
            : photos.failed || sections.length > 0
              ? ""
              : month
                ? `No photos in ${monthText(month)}.`
                : "No other photos found around your visits."}
        </p>
        {!month && !reading && !photos.failed && !photos.complete && (
          <Button variant="secondary" onClick={photos.older}>
            Show older photos
          </Button>
        )}
      </div>
      <div className="add-photos-foot">
        {problem ? (
          <ErrorMessage>{problem}</ErrorMessage>
        ) : (
          <p className="side-note">
            {month
              ? "Your photos from this month, newest first."
              : "Taken within 1 hour of a visit and at most 500 m away."}
          </p>
        )}
        <div className="actions">
          <Button variant="plain" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={onAdd} disabled={saving || picked.size === 0}>
            {saving ? "Adding…" : picked.size === 0 ? "Add photos" : `Add ${countText(picked.size)}`}
          </Button>
        </div>
      </div>
    </>
  )
}
