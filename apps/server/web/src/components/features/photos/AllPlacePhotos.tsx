/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import type { Photo } from "../../../api/immich.ts"
import type { PhotoSource } from "../../../photos/photoAccess.ts"
import type { PhotoGroup } from "../../../photos/photosByVisit.ts"
import { today } from "../../../utils/dates.ts"
import { Button } from "../../ui/Button.tsx"
import { PhotoDay } from "./PhotoDay.tsx"
import { dayText, lengthText } from "./photoText.ts"
import { Thumbnail } from "./Thumbnail.tsx"
import "./AllPlacePhotos.css"

type Props = {
  /** Newest first. */
  groups: PhotoGroup[]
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
      {groups.map(({ visit, date, photos }) => (
        <PhotoDay key={visit?.start ?? date} day={dayText(date, now)} detail={visit && lengthText(visit)}>
          <div className="all-photos-visit">
            {photos.map((photo) => (
              <Thumbnail key={photo.id} photo={photo} source={source} onOpen={() => onOpen(photo)} />
            ))}
          </div>
        </PhotoDay>
      ))}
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
