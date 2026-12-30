/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import type { Photo } from "../../../api/immich.ts"
import type { Entry } from "../../../history/timeline.ts"
import type { PhotoSource } from "../../../hooks/useDayPhotos.ts"
import { PhotoDialog } from "./PhotoDialog.tsx"
import { Thumbnail } from "./Thumbnail.tsx"
import "./EntryPhotos.css"

const SHOWN = 5

type Props = { entry: Entry; photos: Photo[]; source: PhotoSource }

/** The first photos of a stay or trip, in its row. A click opens one large, where the arrows go through all of them. */
export function EntryPhotos({ entry, photos, source }: Props) {
  const [opened, setOpened] = useState<number | null>(null)
  return (
    <div className="entry-photos">
      {photos.slice(0, SHOWN).map((photo, i) => (
        <Thumbnail
          key={photo.id}
          photo={photo}
          source={source}
          more={i === SHOWN - 1 ? photos.length - SHOWN : 0}
          onOpen={() => setOpened(i)}
        />
      ))}
      {opened !== null && (
        <PhotoDialog entry={entry} photos={photos} first={opened} source={source} onClose={() => setOpened(null)} />
      )}
    </div>
  )
}
