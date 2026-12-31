/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useRef } from "react"
import type { ImmichKey, Photo } from "../../../api/immich.ts"
import { usePhotoImage } from "../../../hooks/usePhotoImage.ts"
import { useSeen } from "../../../hooks/useSeen.ts"
import { CheckIcon } from "../../ui/icons.tsx"
import { timeText } from "./photoText.ts"
import "./Thumbnail.css"

type Props = {
  photo: Photo
  source: ImmichKey
  /** `preview` for a tile larger than Immich's thumbnails. */
  size?: "thumbnail" | "preview"
  /** A text over the photo, such as "+3". */
  over?: string
  /** What the button is called when it opens more than its photo. */
  label?: string
  /** Whether the photo is picked, where a click picks it. */
  picked?: boolean
  disabled?: boolean
  onOpen: () => void
}

/** A square thumbnail that opens the photo large, or picks it. It loads once it comes into view. */
export function Thumbnail({ photo, source, size = "thumbnail", over, label, picked, disabled, onOpen }: Props) {
  const ref = useRef<HTMLButtonElement>(null)
  const seen = useSeen(ref)
  const { image } = usePhotoImage(source, seen ? photo.id : null, size)
  return (
    <button
      ref={ref}
      type="button"
      className="thumbnail pressable"
      aria-label={label ?? `Photo, ${timeText(photo)}`}
      aria-pressed={picked}
      disabled={disabled}
      onClick={onOpen}
    >
      {image && <img src={image} alt="" />}
      {over && <span className="thumbnail-over">{over}</span>}
      {picked && (
        <span className="thumbnail-check">
          <CheckIcon />
        </span>
      )}
    </button>
  )
}
