/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import type { Photo } from "../../../api/immich.ts"
import type { PhotoSource } from "../../../photos/photoAccess.ts"
import type { Visit } from "../../../places/visits.ts"
import { today } from "../../../utils/dates.ts"
import { Button } from "../../ui/Button.tsx"
import { visitTexts } from "./photoText.ts"
import { Thumbnail } from "./Thumbnail.tsx"
import "./AllPlacePhotos.css"

type Props = {
  /** The visits with photos, newest first. */
  groups: { visit: Visit; photos: Photo[] }[]
  source: PhotoSource
  reading: boolean
  /** Reads older photos; undefined when there are none left to read. */
  onOlder?: () => void
  onOpen: (photo: Photo) => void
  /** The title, where the page has none of its own. */
  children?: ReactNode
}

/** All photos of a place that were read, by visit. */
export function AllPlacePhotos({ groups, source, reading, onOlder, onOpen, children }: Props) {
  const now = today()
  return (
    <div className="all-photos">
      {children}
      {groups.map(({ visit, photos }) => {
        const { day, length } = visitTexts(visit, now)
        return (
          <section key={visit.start} aria-label={`${day}, ${length}`}>
            <h3>
              {day} <span>{length}</span>
            </h3>
            <div className="all-photos-visit">
              {photos.map((photo) => (
                <Thumbnail key={photo.id} photo={photo} source={source} onOpen={() => onOpen(photo)} />
              ))}
            </div>
          </section>
        )
      })}
      <p className="side-note" role="status">
        {reading && "Loading photos…"}
      </p>
      {!reading && onOlder && (
        <Button variant="secondary" onClick={onOlder}>
          Show older photos
        </Button>
      )}
    </div>
  )
}
