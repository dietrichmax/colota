/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import { type Photo, readPhotos } from "../api/immich.ts"
import { type PhotoSource, readPhotoAccess } from "../photos/photoAccess.ts"
import { monthOf, nextMonth, photosByVisit } from "../photos/photosByVisit.ts"
import type { Visit } from "../places/visits.ts"
import { useLoad } from "./useLoad.ts"
import { usePhotoChoices } from "./usePhotoChoices.ts"
import type { EditNote } from "./useTripEdits.ts"

/** How many photos the page of a place shows, and so when the first search ends. */
export const FIRST_PHOTOS = 5
const MONTHS_AT_A_TIME = 12

const NO_VISITS: Visit[] = []
const NO_PLACES: NamedPlace[] = []

/**
 * The photos of a place's `visits`, which come newest first. It reads the months that have a visit one after the other,
 * newest first, until `FIRST_PHOTOS` are found, and `older` reads the next twelve. `source` is null without Immich.
 */
export function usePlacePhotos(
  recoveryKey: Uint8Array,
  placeId: string,
  places: readonly NamedPlace[] | null,
  visits: Visit[] | null,
  setNote: (note: EditNote | null) => void
) {
  const access = useLoad(useCallback(() => readPhotoAccess(recoveryKey), [recoveryKey]))
  const source = access.data?.source ?? null
  const { choices, change, hide } = usePhotoChoices(recoveryKey, access.data?.choices, setNote)
  const on = !choices.placesOff.has(placeId)
  const [read, setRead] = useState<ReadonlyMap<string, Photo[]>>(new Map())
  const [goal, setGoal] = useState({ months: MONTHS_AT_A_TIME, photos: FIRST_PHOTOS })
  const [failedFor, setFailedFor] = useState<PhotoSource | null>(null)
  const shown = source && on && visits ? visits : NO_VISITS

  const months = useMemo(() => [...new Set(shown.map(({ date }) => monthOf(date)))], [shown])
  const groups = useMemo(() => photosByVisit(shown, places ?? NO_PLACES, read, choices), [shown, places, read, choices])
  const photos = useMemo(() => groups.flatMap(({ photos }) => photos), [groups])
  const done = months.filter((month) => read.has(month)).length
  const next = nextMonth(months, read, photos.length, goal)
  const failed = access.failed || (source !== null && failedFor === source)

  useEffect(() => {
    if (!source || !next || failed) return
    let current = true
    readPhotos(source, next).then(
      (found) => current && setRead((read) => new Map(read).set(next, found)),
      () => current && setFailedFor(source)
    )
    return () => {
      current = false
    }
  }, [source, next, failed])

  return {
    source,
    on,
    groups,
    photos,
    /** Whether every month with a visit was read. */
    complete: done === months.length,
    reading: !failed && next !== undefined,
    failed,
    older: () => setGoal({ months: done + MONTHS_AT_A_TIME, photos: Infinity }),
    // Another Immich may be connected by now, so nothing read from the old one stays.
    retry: () => {
      setRead(new Map())
      access.reload()
    },
    change,
    hide
  }
}
