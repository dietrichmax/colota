/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useRef } from "react"
import { type Photo, readPhotos } from "../api/immich.ts"
import { type PhotoAccess, readPhotoAccess } from "../photos/photoAccess.ts"
import { monthOf } from "../photos/photosByVisit.ts"
import { readOnce } from "../utils/readOnce.ts"
import { useLoad } from "./useLoad.ts"
import { usePhotoChoices } from "./usePhotoChoices.ts"
import type { EditNote } from "./useTripEdits.ts"

type Read<T> = { current: Promise<T> | null }

/** The photos of the month a day is in, null for no day and without Immich. Each month is read once per visit. */
export function useDayPhotos(recoveryKey: Uint8Array, date: string | null, setNote: (note: EditNote | null) => void) {
  const access = useRef<Read<PhotoAccess | null>>({ current: null })
  const months = useRef(new Map<string, Read<Photo[]>>())
  const month = date && monthOf(date)

  const read = useCallback(async () => {
    if (!month) return null
    const connected = await readOnce(access.current, () => readPhotoAccess(recoveryKey))
    if (!connected) return null
    const kept = months.current.get(month) ?? { current: null }
    months.current.set(month, kept)
    try {
      return { ...connected, photos: await readOnce(kept, () => readPhotos(connected.source, month)) }
    } catch (error) {
      // An admin may have connected another Immich, so Try again reads the server's Immich and the key again.
      access.current = { current: null }
      months.current.clear()
      throw error
    }
  }, [recoveryKey, month])
  const load = useLoad(read)
  const { choices, hide } = usePhotoChoices(recoveryKey, load.data?.choices, setNote)
  return { ...load, choices, hide }
}
