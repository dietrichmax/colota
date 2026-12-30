/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useRef } from "react"
import { type ImmichKey, type Photo, readImmich, readPhotos } from "../api/immich.ts"
import { readPhotoList } from "../photos/photoList.ts"
import { readOnce } from "../utils/readOnce.ts"
import { useLoad } from "./useLoad.ts"

/** The user's key for Immich and the address the browser opens Immich at, null when an admin gave none. */
export type PhotoSource = ImmichKey & { openAddress: string | null }

/** Null when the server or the user isn't connected. */
async function readSource(recoveryKey: Uint8Array): Promise<PhotoSource | null> {
  const immich = await readImmich()
  if (!immich) return null
  const { key } = await readPhotoList(recoveryKey)
  return key ? { key, connection: immich.connection, openAddress: immich.openAddress } : null
}

type Read<T> = { current: Promise<T> | null }

/** The photos of the month a day is in, null for no day and without Immich. Each month is read once per visit. */
export function useDayPhotos(recoveryKey: Uint8Array, date: string | null) {
  const source = useRef<Read<PhotoSource | null>>({ current: null })
  const months = useRef(new Map<string, Read<Photo[]>>())
  const month = date?.slice(0, 7)

  const read = useCallback(async () => {
    if (!month) return null
    const connected = await readOnce(source.current, () => readSource(recoveryKey))
    if (!connected) return null
    const kept = months.current.get(month) ?? { current: null }
    months.current.set(month, kept)
    try {
      return { source: connected, photos: await readOnce(kept, () => readPhotos(connected, month)) }
    } catch (error) {
      // An admin may have connected another Immich, so Try again reads the server's Immich and the key again.
      source.current = { current: null }
      months.current.clear()
      throw error
    }
  }, [recoveryKey, month])
  return useLoad(read)
}
