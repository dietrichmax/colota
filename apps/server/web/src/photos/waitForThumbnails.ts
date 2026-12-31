/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Photo } from "../api/immich.ts"
import { wait } from "../utils/wait.ts"
import { dateTaken, monthOf } from "./photosByVisit.ts"
import type { Uploaded } from "./uploadPhotos.ts"

/**
 * Asks Immich for photos that were just uploaded until each has a thumbnail or `signal` aborts, less often each time.
 * `moved` are the ones among `ready` that belong to another month: Immich may know the date of a photo only then.
 */
export async function waitForThumbnails(
  photos: readonly Uploaded[],
  read: (id: string) => Promise<{ photo: Photo; ready: boolean }>,
  signal: AbortSignal
): Promise<{ ready: Uploaded[]; moved: Uploaded[] }> {
  const ready = photos.filter((photo) => photo.ready)
  const moved: Uploaded[] = []
  let left = photos.filter((photo) => !photo.ready)
  for (let seconds = 1; left.length && !signal.aborted; seconds *= 2) {
    const waiting: Uploaded[] = []
    for (const photo of left) {
      const now = signal.aborted ? null : await read(photo.photo).catch(() => null)
      if (!now?.ready) {
        waiting.push(photo)
        continue
      }
      const found = { ...photo, month: monthOf(dateTaken(now.photo)), ready: true }
      ready.push(found)
      if (found.month !== photo.month) moved.push(found)
    }
    left = waiting
    if (left.length) await wait(seconds, signal).catch(() => {})
  }
  return { ready, moved }
}
