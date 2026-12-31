/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import type { NamedPlace } from "../../../../../../../packages/shared/src/places.ts"
import type { Photo } from "../../../api/immich.ts"
import { addMonths, EARLIEST_DATE, formatDate } from "../../../history/range.ts"
import type { PlacePhotosRead } from "../../../hooks/usePlacePhotos.ts"
import type { PhotoSource } from "../../../photos/photoAccess.ts"
import { monthOf } from "../../../photos/photosByVisit.ts"
import { photosAroundVisits, photosOfMonth } from "../../../photos/photosToAdd.ts"
import type { Visit } from "../../../places/visits.ts"
import { today } from "../../../utils/dates.ts"
import { ListTooLong } from "../../../utils/sealedList.ts"
import { Button } from "../../ui/Button.tsx"
import { Choices } from "../../ui/Choices.tsx"
import { Dialog } from "../../ui/Dialog.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { IconButton } from "../../ui/IconButton.tsx"
import { CloseIcon } from "../../ui/icons.tsx"
import { PhotoDay } from "./PhotoDay.tsx"
import { countText, dayText, hereText, timeText } from "./photoText.ts"
import { Thumbnail } from "./Thumbnail.tsx"
import "./AddPhotosDialog.css"

type Tab = "around" | "all"

const monthText = (month: string) => formatDate(`${month}-01`, { month: "long", year: "numeric" })

/** The months up to this one, newest first. */
function monthsUntil(date: string): string[] {
  const months: string[] = []
  for (let month = date; month >= EARLIEST_DATE; month = addMonths(month, -1)) months.push(monthOf(month))
  return months
}

type Props = {
  place: NamedPlace
  visits: Visit[]
  source: PhotoSource
  photos: PlacePhotosRead
  onClose: () => void
}

/** Adds photos to a place: the ones taken around its visits, or any other. Open while mounted. */
export function AddPhotosDialog({ place, visits, source, photos, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const now = today()
  const [tab, setTab] = useState<Tab>("around")
  const [month, setMonth] = useState(monthOf(now))
  const [picked, setPicked] = useState<ReadonlyMap<string, Photo>>(new Map())
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const { read, groups, choices, searchAll, readMonth } = photos

  useLayoutEffect(() => ref.current?.showModal(), [])
  useEffect(searchAll, [searchAll])
  useEffect(() => {
    if (tab === "all") readMonth(month)
  }, [tab, month, readMonth])

  const shown = useMemo(() => new Set(groups.flatMap(({ photos }) => photos.map(({ id }) => id))), [groups])
  const sections = useMemo(() => {
    if (tab === "all") {
      const visible = (read.get(month) ?? []).filter(({ id }) => !choices.hidden.has(id))
      return photosOfMonth(visible, month).map(({ date, photos }) => ({ key: date, date, visit: null, photos }))
    }
    return photosAroundVisits(place, visits, read, (id) => choices.hidden.has(id) || shown.has(id)).map(
      ({ visit, photos }) => ({ key: `${visit.start}`, date: visit.date, visit, photos })
    )
  }, [tab, month, read, place, visits, choices, shown])
  const reading = tab === "all" ? !photos.failed && !read.has(month) : photos.reading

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
      ref.current?.close()
    } catch (error) {
      setProblem(
        error instanceof ListTooLong
          ? "You can't add this many photos. Pick fewer, or remove some you added before."
          : "Adding the photos didn't work. Try again."
      )
      setSaving(false)
    }
  }

  return (
    <Dialog ref={ref} className="add-photos" title={`Add photos to ${place.name}`} busy={saving} onClose={onClose}>
      <IconButton label="Close" onClick={() => ref.current?.close()} disabled={saving}>
        <CloseIcon size={24} />
      </IconButton>
      <div className="add-photos-tabs">
        <Choices
          label="Photos to pick from"
          options={[
            { value: "around", label: "Around your visits" },
            { value: "all", label: "All photos" }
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
      <div className="add-photos-list" key={tab === "all" ? month : tab} inert={saving}>
        {sections.map(({ key, date, visit, photos }) => (
          <PhotoDay key={key} day={dayText(date, now, visit ? "short" : "long")} detail={visit && hereText(visit)}>
            <div className="add-photos-grid">
              {photos.map((photo) => {
                const there = shown.has(photo.id)
                return (
                  <Thumbnail
                    key={photo.id}
                    photo={photo}
                    source={source}
                    label={there ? `Photo, ${timeText(photo)}, already at ${place.name}` : undefined}
                    picked={there || picked.has(photo.id)}
                    disabled={there}
                    onOpen={() => pick(photo)}
                  />
                )
              })}
            </div>
          </PhotoDay>
        ))}
        {photos.failed && <ErrorMessage onRetry={photos.retry}>Photos couldn't be loaded.</ErrorMessage>}
        <p className="side-note" role="status">
          {reading
            ? "Loading photos…"
            : photos.failed || sections.length > 0
              ? ""
              : tab === "all"
                ? `No photos in ${monthText(month)}.`
                : "No other photos found around your visits."}
        </p>
        {tab === "around" && !reading && !photos.failed && !photos.complete && (
          <Button variant="secondary" onClick={photos.older}>
            Show older photos
          </Button>
        )}
      </div>
      <div className="add-photos-foot">
        {problem ? (
          <ErrorMessage>{problem}</ErrorMessage>
        ) : (
          <p className="side-note">
            {tab === "around"
              ? "Taken within 1 hour of a visit and at most 500 m away."
              : "Your photos from this month, newest first."}
          </p>
        )}
        <div className="actions">
          <Button variant="plain" onClick={() => ref.current?.close()} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={add} disabled={saving || picked.size === 0}>
            {saving ? "Adding…" : picked.size === 0 ? "Add photos" : `Add ${countText(picked.size)}`}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
