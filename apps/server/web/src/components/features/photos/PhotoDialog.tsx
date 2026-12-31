/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type KeyboardEvent, type TouchEvent, useEffect, useLayoutEffect, useRef, useState } from "react"
import type { Photo } from "../../../api/immich.ts"
import type { Entry } from "../../../history/timeline.ts"
import { usePhotoImage } from "../../../hooks/usePhotoImage.ts"
import type { PhotoSource } from "../../../photos/photoAccess.ts"
import type { ShownPhoto } from "../../../photos/photosByEntry.ts"
import { Button } from "../../ui/Button.tsx"
import { IconButton } from "../../ui/IconButton.tsx"
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, ExternalLinkIcon, HideIcon } from "../../ui/icons.tsx"
import { duringText, takenText } from "./photoText.ts"
import "./PhotoDialog.css"

const SWIPE_PX = 50

type Props = {
  /** The visit or trip a photo was taken on. Not called for an added photo. */
  entryOf: (photo: Photo) => Entry
  photos: ShownPhoto[]
  /** The photo to start with, by its place in `photos`. */
  first: number
  source: PhotoSource
  /** Hides the photo, or takes an added one out of its place, false when that failed. */
  onHide: (photo: Photo) => Promise<boolean>
  onClose: () => void
}

/** One photo on the whole window. The arrow buttons and keys and a swipe go through the others. Open while mounted. */
export function PhotoDialog({ entryOf, photos, first, source, onHide, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [picked, setPicked] = useState(first)
  // Hiding a photo leaves fewer, as can the places once they have loaded.
  const index = Math.min(picked, photos.length - 1)
  const photo = photos[index]
  const { image, failed } = usePhotoImage(source, photo.id, "preview")
  const touchedAt = useRef<number | null>(null)
  const hiding = useRef(false)

  useLayoutEffect(() => ref.current?.showModal(), [])
  // The arrow button goes away at the first and last photo. Without its focus the arrow keys would stop working.
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus()
  }, [photo.id])

  const step = (by: number) => setPicked(Math.max(0, Math.min(photos.length - 1, index + by)))

  // The button isn't disabled meanwhile, which would take the focus and with it the arrow keys out of the dialog.
  async function hide() {
    if (hiding.current) return
    hiding.current = true
    const hidden = await onHide(photo)
    hiding.current = false
    if (hidden && photos.length === 1) onClose()
  }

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
            <p className="photo-during">
              {photo.addedTo ? `Added to ${photo.addedTo.name}` : duringText(entryOf(photo))}
            </p>
          </div>
          <div className="photo-actions">
            <Button onClick={hide}>
              {photo.addedTo ? <CloseIcon /> : <HideIcon />}
              {photo.addedTo ? `Remove from ${photo.addedTo.name}` : "Hide in Colota"}
            </Button>
            {source.openAddress && (
              <a
                className="button"
                href={`${source.openAddress}/photos/${encodeURIComponent(photo.id)}`}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLinkIcon />
                Open in Immich
              </a>
            )}
          </div>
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
