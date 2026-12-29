/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import type { Photo } from "../../../api/immich.ts"
import type { TripEntry } from "../../../history/timeline.ts"
import type { PhotoSource } from "../../../hooks/useDayPhotos.ts"
import { Button } from "../../ui/Button.tsx"
import { Rows } from "../../ui/Rows.tsx"
import { PhotoDialog } from "./PhotoDialog.tsx"
import { Thumbnail } from "./Thumbnail.tsx"
import "./TripPhotos.css"

const FIRST = 8

type Props = { entry: TripEntry; photos: Photo[]; source: PhotoSource }

/** The photos of a trip on its page. */
export function TripPhotos({ entry, photos, source }: Props) {
  const [all, setAll] = useState(false)
  const [opened, setOpened] = useState<number | null>(null)
  return (
    <Rows
      titled
      label="Photos"
      action={
        photos.length > FIRST && (
          <Button variant="plain" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `All ${photos.length.toLocaleString()}`}
          </Button>
        )
      }
    >
      <div className="trip-photos">
        {photos.slice(0, all ? undefined : FIRST).map((photo, i) => (
          <Thumbnail key={photo.id} photo={photo} apiKey={source.key} onOpen={() => setOpened(i)} />
        ))}
      </div>
      {opened !== null && (
        <PhotoDialog entry={entry} photos={photos} first={opened} source={source} onClose={() => setOpened(null)} />
      )}
    </Rows>
  )
}
