/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useRef, useState } from "react"
import type { NamedPlace } from "../../../../../../../packages/shared/src/places.ts"
import type { PhotoUploads, UploadRow } from "../../../hooks/usePhotoUpload.ts"
import { Button } from "../../ui/Button.tsx"
import { IconButton } from "../../ui/IconButton.tsx"
import { CloseIcon, ImageIcon } from "../../ui/icons.tsx"
import { countText, takenText } from "./photoText.ts"
import { newPhotoText, problemText, skippedText } from "./uploadText.ts"
import "./UploadPhotos.css"

// With the endings, since a browser may not know the type of a HEIC.
const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"

type Props = {
  uploads: PhotoUploads
  place: NamedPlace
  onUpload: () => void
  /** Closes the dialog. While photos are uploading, Cancel stops them instead. */
  onCancel: () => void
}

/** Picks photos from this device and uploads them. They can be dropped anywhere on the page. */
export function UploadPhotos({ uploads, place, onUpload, onCancel }: Props) {
  const { rows, skipped, progress, uploaded, add, remove, stop } = uploads
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [over, setOver] = useState(false)
  const locked = progress !== null
  const dropped = useRef(add)
  dropped.current = locked ? () => {} : add

  // On the whole window, or a file dropped beside the field would open in place of the page.
  useEffect(() => {
    const listening = new AbortController()
    const { signal } = listening
    const drag = (event: DragEvent) => {
      event.preventDefault()
      setOver(event.type === "dragover")
    }
    addEventListener("dragover", drag, { signal })
    addEventListener("dragleave", drag, { signal })
    addEventListener(
      "drop",
      (event) => {
        drag(event)
        dropped.current([...(event.dataTransfer?.files ?? [])])
      },
      { signal }
    )
    return () => listening.abort()
  }, [])

  const reading = rows.some(({ photo }) => !photo)
  const adds = rows.some(({ photo }) => photo && "at" in photo.location)
  const choose = () => input.current!.click()
  // The focus would be lost with the row's button. Of the two buttons that choose files only one is visible.
  function removeRow(file: File, button: HTMLElement) {
    const row = button.closest("li")!
    const next = row.nextElementSibling ?? row.previousElementSibling
    const buttons =
      next?.querySelectorAll("button") ??
      list.current!.querySelectorAll<HTMLElement>(".upload-drop button, .upload-choose button")
    for (const button of buttons) button.focus()
    remove([file])
  }
  const status = progress
    ? `Uploading ${progress.number.toLocaleString()} of ${progress.total.toLocaleString()}…`
    : [uploaded > 0 && `${countText(uploaded)} uploaded.`, skipped > 0 && skippedText(skipped)]
        .filter(Boolean)
        .join(" ")
  return (
    <>
      <div ref={list} className="add-photos-list">
        <div className={over && !locked ? "upload-drop over" : "upload-drop"} inert={locked}>
          <span>Drop photos here or</span>{" "}
          <Button variant="plain" onClick={choose}>
            choose files
          </Button>
        </div>
        <div className="upload-choose" inert={locked}>
          <Button variant="plain" onClick={choose}>
            {rows.length ? "Choose more photos" : "Choose photos"}
          </Button>
        </div>
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(event) => {
            const files = [...(event.target.files ?? [])]
            event.target.value = ""
            add(files)
          }}
        />
        {rows.length > 0 && (
          <ul className="upload-rows">
            {rows.map((row) => (
              <UploadPhoto
                key={row.image}
                row={row}
                place={place.name}
                onRemove={locked ? undefined : (button) => removeRow(row.file, button)}
              />
            ))}
          </ul>
        )}
      </div>
      <div className="add-photos-foot">
        <p className="side-note" role="status">
          {status ||
            (rows.length === 0
              ? "JPEG, HEIC, PNG and WebP up to 100 MB."
              : adds
                ? "Goes to your Immich, which can read the added location."
                : "Goes to your Immich.")}
        </p>
        <div className="actions">
          <Button variant="plain" onClick={locked ? stop : onCancel}>
            Cancel
          </Button>
          <Button onClick={onUpload} disabled={locked || reading || rows.length === 0}>
            {locked ? "Uploading…" : rows.length ? `Upload ${countText(rows.length)}` : "Upload photos"}
          </Button>
        </div>
      </div>
    </>
  )
}

function UploadPhoto({
  row,
  place,
  onRemove
}: {
  row: UploadRow
  place: string
  onRemove?: (button: HTMLElement) => void
}) {
  const { file, image, photo, problem } = row
  // Most browsers can't show a HEIC.
  const [shows, setShows] = useState(true)
  const title = photo ? takenText(photo) : file.name
  return (
    <li className="upload-row">
      <span className="upload-image">
        {shows ? (
          <img src={image} alt="" loading="lazy" decoding="async" onError={() => setShows(false)} />
        ) : (
          <ImageIcon />
        )}
      </span>
      <span className="upload-text">
        <span>{title}</span>
        {problem ? (
          <span className="upload-problem">{problemText(problem, place)}</span>
        ) : (
          <span>{photo ? newPhotoText(photo, place) : "Reading…"}</span>
        )}
      </span>
      <IconButton
        label={`Remove ${file.name}`}
        onClick={(event) => onRemove?.(event.currentTarget)}
        disabled={!onRemove}
      >
        <CloseIcon />
      </IconButton>
    </li>
  )
}
