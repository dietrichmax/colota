/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Photo } from "../../../api/immich.ts"
import { usePhotoImage } from "../../../hooks/usePhotoImage.ts"
import { timeText } from "./photoText.ts"
import "./Thumbnail.css"

type Props = {
  photo: Photo
  apiKey: string
  /** How many photos come after this one, shown over it. */
  more?: number
  onOpen: () => void
}

/** A photo cut to a square, which opens it large. */
export function Thumbnail({ photo, apiKey, more = 0, onOpen }: Props) {
  const { image } = usePhotoImage(apiKey, photo.id, "thumbnail")
  const label = `Photo, ${timeText(photo)}`
  return (
    <button
      type="button"
      className="thumbnail pressable"
      aria-label={more ? `${label}, and ${more} more` : label}
      onClick={onOpen}
    >
      {image && <img src={image} alt="" />}
      {more > 0 && <span className="thumbnail-more">+{more}</span>}
    </button>
  )
}
