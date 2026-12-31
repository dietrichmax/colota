/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import type { NamedPlace } from "../../../../../../../packages/shared/src/places.ts"
import { type Photo, readImmichAccount } from "../../../api/immich.ts"
import { addMonths, EARLIEST_DATE } from "../../../history/range.ts"
import { useLoad } from "../../../hooks/useLoad.ts"
import { usePhotoUpload } from "../../../hooks/usePhotoUpload.ts"
import type { PlacePhotosRead } from "../../../hooks/usePlacePhotos.ts"
import type { PhotoSource } from "../../../photos/photoAccess.ts"
import { monthOf } from "../../../photos/photosByVisit.ts"
import type { Visit } from "../../../places/visits.ts"
import { today } from "../../../utils/dates.ts"
import { ListTooLong } from "../../../utils/sealedList.ts"
import { Choices } from "../../ui/Choices.tsx"
import { Dialog } from "../../ui/Dialog.tsx"
import { IconButton } from "../../ui/IconButton.tsx"
import { CloseIcon } from "../../ui/icons.tsx"
import { mayUpload } from "./keyText.ts"
import { countText, monthText } from "./photoText.ts"
import { PickPhotos } from "./PickPhotos.tsx"
import { UploadPhotos } from "./UploadPhotos.tsx"
import "./AddPhotosDialog.css"

type Tab = "around" | "all" | "upload"

/** The months up to this one, newest first. */
function monthsUntil(date: string): string[] {
  const months: string[] = []
  for (let month = date; month >= EARLIEST_DATE; month = addMonths(month, -1)) months.push(monthOf(month))
  return months
}

type Props = {
  recoveryKey: Uint8Array
  place: NamedPlace
  visits: Visit[]
  source: PhotoSource
  photos: PlacePhotosRead
  /** Gets the text that says how many photos were uploaded, once the dialog closes. */
  onUploaded: (message: string) => void
  onClose: () => void
}

/** Adds photos to a place: the ones taken around its visits, any other or new ones. Open while mounted. */
export function AddPhotosDialog({ recoveryKey, place, visits, source, photos, onUploaded, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const now = today()
  const [tab, setTab] = useState<Tab>("around")
  const [month, setMonth] = useState(monthOf(now))
  const [picked, setPicked] = useState<ReadonlyMap<string, Photo>>(new Map())
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const { choices, searchAll, readMonth } = photos
  const check = useLoad(useCallback(() => readImmichAccount(source), [source]))
  const uploads = usePhotoUpload(recoveryKey, place, source, choices.addsLocation, (uploaded) =>
    photos.addUploaded(place, uploaded)
  )
  const uploading = uploads.progress !== null

  useLayoutEffect(() => ref.current?.showModal(), [])
  useEffect(searchAll, [searchAll])
  useEffect(() => {
    if (tab === "all") readMonth(month)
  }, [tab, month, readMonth])

  function pick(photo: Photo) {
    const next = new Map(picked)
    if (!next.delete(photo.id)) next.set(photo.id, photo)
    setPicked(next)
  }

  async function add() {
    setSaving(true)
    setProblem(null)
    try {
      await photos.add(place, [...picked.values()])
      if (!uploads.rows.length) return ref.current?.close()
      // The files chosen in the other tab would be gone.
      setPicked(new Map())
      setTab("upload")
      setSaving(false)
    } catch (error) {
      setProblem(
        error instanceof ListTooLong
          ? "You can't add this many photos. Pick fewer, or remove some you added before."
          : "Adding the photos didn't work. Try again."
      )
      setSaving(false)
    }
  }

  async function upload() {
    const { done, left } = await uploads.start()
    if (!done || left || picked.size) return
    onUploaded(`${countText(done)} uploaded`)
    ref.current?.close()
  }

  const busy = saving || uploading
  return (
    <Dialog ref={ref} className="add-photos" title={`Add photos to ${place.name}`} busy={busy} onClose={onClose}>
      <IconButton label="Close" onClick={() => ref.current?.close()} disabled={busy}>
        <CloseIcon size={24} />
      </IconButton>
      <div className="add-photos-tabs" inert={busy}>
        <Choices
          label="Photos to pick from"
          options={[
            { value: "around", label: "Around your visits" },
            { value: "all", label: "All photos" },
            ...(check.data?.kind === "ok" && mayUpload(check.data.account)
              ? [{ value: "upload" as const, label: "Upload" }]
              : [])
          ]}
          value={tab}
          onPick={setTab}
        />
        {tab === "all" && (
          <select aria-label="Month" value={month} onChange={(event) => setMonth(event.target.value)}>
            {monthsUntil(now).map((month) => (
              <option key={month} value={month}>
                {monthText(month)}
              </option>
            ))}
          </select>
        )}
      </div>
      {tab === "upload" ? (
        <UploadPhotos uploads={uploads} place={place} onUpload={upload} onCancel={() => ref.current?.close()} />
      ) : (
        <PickPhotos
          key={tab === "all" ? month : tab}
          place={place}
          visits={visits}
          source={source}
          photos={photos}
          month={tab === "all" ? month : null}
          picked={picked}
          onPick={pick}
          problem={problem}
          saving={saving}
          onAdd={add}
          onCancel={() => ref.current?.close()}
        />
      )}
    </Dialog>
  )
}
