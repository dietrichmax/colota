/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Photo } from "../../../api/immich.ts"
import { FIRST_PHOTOS } from "../../../hooks/usePlacePhotos.ts"
import type { PhotoSource } from "../../../photos/photoAccess.ts"
import { Button } from "../../ui/Button.tsx"
import { PlusIcon } from "../../ui/icons.tsx"
import { Rows } from "../../ui/Rows.tsx"
import { countText } from "./photoText.ts"
import { Thumbnail } from "./Thumbnail.tsx"
import "./PlacePhotos.css"

type Props = {
  /** Newest first. */
  photos: Photo[]
  source: PhotoSource
  /** Whether these are all photos of the place, so they can be counted. */
  complete: boolean
  /** Whether more may come by themselves, so nothing covers the last photo yet. */
  reading: boolean
  onOpen: (index: number) => void
  onAll: () => void
  onAdd: () => void
}

/** The newest photos of a place on its page, the first one large. The last one opens the rest. */
export function PlacePhotos({ photos, source, complete, reading, onOpen, onAll, onAdd }: Props) {
  const first = photos.slice(0, FIRST_PHOTOS)
  const all = complete
    ? { text: `+${(photos.length - FIRST_PHOTOS + 1).toLocaleString()}`, label: `All ${countText(photos.length)}` }
    : { text: "All", label: "All photos" }
  const hasMore = !reading && (!complete || photos.length > FIRST_PHOTOS)
  return (
    <Rows
      titled
      label="Photos"
      action={
        <Button variant="plain" aria-haspopup="dialog" onClick={onAdd}>
          <PlusIcon />
          Add photos
        </Button>
      }
    >
      {first.length > 0 && (
        <div className="place-photos">
          {first.map((photo, i) => {
            const last = hasMore && i === first.length - 1
            return (
              <Thumbnail
                key={photo.id}
                photo={photo}
                source={source}
                size={i === 0 ? "preview" : "thumbnail"}
                over={last ? all.text : undefined}
                label={last ? all.label : undefined}
                onOpen={last ? onAll : () => onOpen(i)}
              />
            )
          })}
        </div>
      )}
    </Rows>
  )
}
