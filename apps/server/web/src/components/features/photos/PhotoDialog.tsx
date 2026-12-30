/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type KeyboardEvent, type TouchEvent, useEffect, useLayoutEffect, useRef, useState } from "react"
import type { Photo } from "../../../api/immich.ts"
import type { Entry } from "../../../history/timeline.ts"
import type { PhotoSource } from "../../../hooks/useDayPhotos.ts"
import { usePhotoImage } from "../../../hooks/usePhotoImage.ts"
import { IconButton } from "../../ui/IconButton.tsx"
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, ExternalLinkIcon } from "../../ui/icons.tsx"
import { duringText, takenText } from "./photoText.ts"
import "./PhotoDialog.css"

const SWIPE_PX = 50

type Props = {
  entry: Entry
  photos: Photo[]
  /** The photo to start with, by its place in `photos`. */
  first: number
  source: PhotoSource
  onClose: () => void
}

/** One photo on the whole window. The arrow buttons and keys and a swipe go through the others. Open while mounted. */
export function PhotoDialog({ entry, photos, first, source, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [index, setIndex] = useState(first)
  // Fewer photos can match once the places have loaded.
  const photo = photos[Math.min(index, photos.length - 1)]
  const { image, failed } = usePhotoImage(source, photo.id, "preview")
  const touchedAt = useRef<number | null>(null)

  useLayoutEffect(() => ref.current?.showModal(), [])
  // The arrow button goes away at the first and last photo. Without its focus the arrow keys would stop working.
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus()
  }, [index])

  const step = (by: number) => setIndex((index) => Math.max(0, Math.min(photos.length - 1, index + by)))

  function onKeyDown({ key }: KeyboardEvent) {
    if (key === "ArrowLeft") step(-1)
    if (key === "ArrowRight") step(1)
  }

  // Two fingers zoom. Zoomed in, one finger moves the photo.
  const onTouchStart = ({ touches }: TouchEvent) => {
    touchedAt.current = touches.length === 1 && window.visualViewport?.scale === 1 ? touches[0].clientX : null
  }

  function onTouchEnd({ changedTouches }: TouchEvent) {
    if (touchedAt.current === null) return
    const moved = changedTouches[0].clientX - touchedAt.current
    touchedAt.current = null
    if (Math.abs(moved) >= SWIPE_PX) step(moved < 0 ? 1 : -1)
  }

  const taken = takenText(photo)
  return (
    <dialog
      ref={ref}
      className="photo-dialog"
      tabIndex={-1}
      aria-label={photos.length > 1 ? `Photo ${index + 1} of ${photos.length}` : "Photo"}
      onClose={onClose}
      onKeyDown={onKeyDown}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <div className="photo-close">
        <IconButton label="Close" onClick={() => ref.current?.close()}>
          <CloseIcon size={24} />
        </IconButton>
      </div>
      <figure>
        <div className="photo-frame" aria-busy={!image && !failed}>
          {image && <img src={image} alt={`Taken ${taken}`} />}
          {failed && <p role="alert">This photo couldn't be loaded.</p>}
        </div>
        <figcaption>
          <div>
            <p className="photo-taken" aria-live="polite">
              {taken}
            </p>
            <p className="photo-during">{duringText(entry)}</p>
          </div>
          {source.openAddress && (
            <a
              className="button photo-open"
              href={`${source.openAddress}/photos/${encodeURIComponent(photo.id)}`}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLinkIcon />
              Open in Immich
            </a>
          )}
        </figcaption>
      </figure>
      {index > 0 && (
        <button type="button" className="photo-step previous" aria-label="Previous photo" onClick={() => step(-1)}>
          <ChevronLeftIcon size={24} />
        </button>
      )}
      {index < photos.length - 1 && (
        <button type="button" className="photo-step next" aria-label="Next photo" onClick={() => step(1)}>
          <ChevronRightIcon size={24} />
        </button>
      )}
    </dialog>
  )
}
