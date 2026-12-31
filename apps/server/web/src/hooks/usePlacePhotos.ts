/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import { type Photo, readPhotos } from "../api/immich.ts"
import { type PhotoSource, readPhotoAccess } from "../photos/photoAccess.ts"
import { addedTo, withUploaded } from "../photos/photoChoices.ts"
import { monthOf, nextMonth, type PhotoGroup, photosByVisit } from "../photos/photosByVisit.ts"
import type { Uploaded } from "../photos/uploadPhotos.ts"
import type { Visit } from "../places/visits.ts"
import { useLoad } from "./useLoad.ts"
import { usePhotoChoices } from "./usePhotoChoices.ts"
import { useUploadedPhotos } from "./useUploadedPhotos.ts"
import type { EditNote } from "./useTripEdits.ts"

/** How many photos the page of a place shows, and so when the first search ends. */
export const FIRST_PHOTOS = 5
const MONTHS_AT_A_TIME = 12

const NO_VISITS: Visit[] = []
const NO_GROUPS: PhotoGroup[] = []

/**
 * The photos of a place's `visits`, which come newest first, and those the user added to it. It reads the months that
 * have a visit or an added photo one after the other, newest first, until `FIRST_PHOTOS` are found, and `older` reads
 * the next twelve. `source` is null without Immich.
 */
export function usePlacePhotos(
  recoveryKey: Uint8Array,
  place: NamedPlace | null,
  places: readonly NamedPlace[] | null,
  visits: Visit[] | null,
  setNote: (note: EditNote | null) => void
) {
  const access = useLoad(useCallback(() => readPhotoAccess(recoveryKey), [recoveryKey]))
  const source = access.data?.source ?? null
  const { choices, change, add, hide } = usePhotoChoices(recoveryKey, access.data?.choices, setNote)
  const on = place !== null && !choices.placesOff.has(place.id)
  const [read, setRead] = useState<ReadonlyMap<string, Photo[]>>(new Map())
  const setMonth = (month: string, photos: Photo[]) => setRead((read) => new Map(read).set(month, photos))
  const { months, hold, release, follow } = useUploadedPhotos(source, read, setMonth)
  const [goal, setGoal] = useState({ months: MONTHS_AT_A_TIME, photos: FIRST_PHOTOS })
  const [pickedMonth, setPickedMonth] = useState<string | null>(null)
  const [failedFor, setFailedFor] = useState<PhotoSource | null>(null)
  const ready = source !== null && on && visits !== null

  const added = useMemo(
    () => new Set(ready ? addedTo(choices, place.id).map(({ month }) => month) : []),
    [ready, choices, place]
  )
  /** The months with a visit, newest first. */
  const visited = useMemo(
    () => [...new Set((ready ? visits : NO_VISITS).map(({ date }) => monthOf(date)))],
    [ready, visits]
  )
  const groups = useMemo(
    () => (ready && places ? photosByVisit(place, visits, places, months, choices) : NO_GROUPS),
    [ready, place, visits, places, months, choices]
  )
  const photos = useMemo(() => groups.flatMap(({ photos }) => photos), [groups])
  const unread = pickedMonth && !read.has(pickedMonth) ? pickedMonth : null
  const next = unread ?? nextMonth(visited, added, read, photos.length, goal)
  const failed = access.failed || (source !== null && failedFor === source)

  useEffect(() => {
    if (!source || !next || failed) return
    let current = true
    readPhotos(source, next).then(
      (found) => current && setMonth(next, found),
      () => current && setFailedFor(source)
    )
    return () => {
      current = false
    }
  }, [source, next, failed])

  /** Adds photos that were just uploaded. Each shows once Immich has its thumbnail. */
  async function addUploaded(place: NamedPlace, photos: Uploaded[]) {
    const store = (photos: Uploaded[]) => change((list) => withUploaded(list, place.id, photos))
    hold(photos)
    try {
      await store(photos)
    } catch (error) {
      release(photos)
      throw error
    }
    void follow(photos, store)
  }

  return {
    source,
    on,
    /** Whether photos can show here and be added. */
    ready,
    /** What is hidden or was added by hand. */
    choices,
    /** The months read so far with all their photos. */
    read: months,
    groups,
    photos,
    /** Whether every month with a visit or an added photo was read. */
    complete: [...visited, ...added].every((month) => read.has(month)),
    reading: !failed && next !== undefined,
    failed,
    older: () =>
      setGoal({ months: visited.findIndex((month) => !read.has(month)) + MONTHS_AT_A_TIME, photos: Infinity }),
    /** Goes on to twelve months, however many photos are found. */
    searchAll: useCallback(() => setGoal((goal) => ({ ...goal, photos: Infinity })), []),
    /** Reads this month next, whether the user was here in it or not. */
    readMonth: setPickedMonth,
    // Another Immich may be connected by now, so nothing read from the old one stays.
    retry: () => {
      setRead(new Map())
      access.reload()
    },
    change,
    add,
    addUploaded,
    hide
  }
}

export type PlacePhotosRead = ReturnType<typeof usePlacePhotos>
