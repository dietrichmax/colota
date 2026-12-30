/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import type { Photo } from "../../../api/immich.ts"
import type { Entry } from "../../../history/timeline.ts"
import type { PhotoSource } from "../../../photos/photoAccess.ts"
import { PhotoDialog } from "./PhotoDialog.tsx"
import { Thumbnail } from "./Thumbnail.tsx"
import { timeText } from "./photoText.ts"
import "./EntryPhotos.css"

const SHOWN = 5

type Props = { entry: Entry; photos: Photo[]; source: PhotoSource; onHide: (photo: Photo) => Promise<boolean> }

/** The first photos of a stay or trip, in its row. A click opens one large, where the arrows go through all of them. */
export function EntryPhotos({ entry, photos, source, onHide }: Props) {
  const more = photos.length - SHOWN
  const [opened, setOpened] = useState<number | null>(null)
  return (
    <div className="entry-photos">
      {photos.slice(0, SHOWN).map((photo, i) => {
        const covered = i === SHOWN - 1 && more > 0
        return (
          <Thumbnail
            key={photo.id}
            photo={photo}
            source={source}
            over={covered ? `+${more}` : undefined}
            label={covered ? `Photo, ${timeText(photo)}, and ${more} more` : undefined}
            onOpen={() => setOpened(i)}
          />
        )
      })}
      {opened !== null && (
        <PhotoDialog
          entryOf={() => entry}
          photos={photos}
          first={opened}
          source={source}
          onHide={onHide}
          onClose={() => setOpened(null)}
        />
      )}
    </div>
  )
}
