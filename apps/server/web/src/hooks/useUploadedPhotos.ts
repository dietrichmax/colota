/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useMemo, useRef, useState } from "react"
import { type Photo, readPhotos, readUploaded } from "../api/immich.ts"
import type { PhotoSource } from "../photos/photoAccess.ts"
import type { Uploaded } from "../photos/uploadPhotos.ts"
import { waitForThumbnails } from "../photos/waitForThumbnails.ts"

const WAIT_MS = 30_000

/**
 * The months of `read` without the uploaded photos Immich is still working on, which have no thumbnail yet. A photo
 * that isn't ready within 30 seconds shows the next time the page opens.
 */
export function useUploadedPhotos(
  source: PhotoSource | null,
  read: ReadonlyMap<string, Photo[]>,
  onMonth: (month: string, photos: Photo[]) => void
) {
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set())
  const open = useRef(new AbortController())
  useEffect(() => {
    const page = (open.current = new AbortController())
    return () => page.abort()
  }, [])
  const months = useMemo(
    () =>
      waiting.size
        ? new Map([...read].map(([month, photos]) => [month, photos.filter(({ id }) => !waiting.has(id))]))
        : read,
    [read, waiting]
  )
  const release = (photos: readonly Uploaded[]) => {
    const ids = new Set(photos.map(({ photo }) => photo))
    setWaiting((waiting) => new Set([...waiting].filter((id) => !ids.has(id))))
  }

  return {
    months,
    /** Leaves the photos without a thumbnail out until `follow` finds it or `release` is called. */
    hold: (photos: readonly Uploaded[]) => {
      const ids = photos.filter(({ ready }) => !ready).map(({ photo }) => photo)
      setWaiting((waiting) => new Set([...waiting, ...ids]))
    },
    release,
    /** Waits for the thumbnails and reads the months again. `onMoved` gets the photos that belong to another month. */
    async follow(photos: readonly Uploaded[], onMoved: (photos: Uploaded[]) => Promise<void>) {
      if (!source) return
      const { signal } = open.current
      const { ready, moved } = await waitForThumbnails(
        photos,
        (id) => readUploaded(source, id),
        AbortSignal.any([signal, AbortSignal.timeout(WAIT_MS)])
      )
      if (signal.aborted) return
      if (moved.length) await onMoved(moved).catch(() => {})
      for (const month of new Set(ready.map(({ month }) => month))) {
        await readPhotos(source, month).then(
          (photos) => onMonth(month, photos),
          () => {}
        )
      }
      release(ready)
    }
  }
}
