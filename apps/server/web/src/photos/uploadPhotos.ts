/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Photo, UploadResult } from "../api/immich.ts"
import { limitOf } from "../api/request.ts"
import { ListTooLong } from "../utils/sealedList.ts"
import { dateTaken, monthOf } from "./photosByVisit.ts"

/** A photo Immich has now. `ready` says whether its thumbnail is there already. */
export type Uploaded = { photo: string; month: string; ready: boolean }

/** Why a photo is not at the place. `hidden` is one that is in Immich's trash or archive. */
export type UploadProblem =
  Exclude<UploadResult, { kind: "ok" }> | { kind: "hidden" | "noTrack" | "notStored" | "listFull" }

/** Photos stored at a time, since each change of the list counts against the limit for reading the history. */
const STORED_AT_ONCE = 20

/** The ones that would fail for every other photo too. */
const ENDS_ALL = ["limited", "refused", "changed", "listFull"]

type Steps<P> = {
  upload: (photo: P, signal: AbortSignal) => Promise<UploadResult | { kind: "noTrack" }>
  read: (id: string) => Promise<{ photo: Photo; ready: boolean; shows: boolean }>
  /** Adds the photos to the place. */
  store: (photos: Uploaded[]) => Promise<void>
}

type Listener<P> = {
  onStart: (photo: P, number: number) => void
  onStored: (photos: P[]) => void
  onProblem: (photo: P, problem: UploadProblem) => void
}

/**
 * Uploads photos one after the other and adds them to the place, a few at a time and the last ones also after `signal`
 * stopped the rest. Returns how many are at the place now.
 */
export async function uploadPhotos<P extends { takenAt: number }>(
  photos: readonly P[],
  { upload, read, store }: Steps<P>,
  { onStart, onStored, onProblem }: Listener<P>,
  signal: AbortSignal
): Promise<number> {
  let done = 0
  let open: { photo: P; uploaded: Uploaded }[] = []
  let ended = false

  async function storeOpen() {
    const storing = open
    open = []
    if (!storing.length) return
    try {
      await store(storing.map(({ uploaded }) => uploaded))
      done += storing.length
      onStored(storing.map(({ photo }) => photo))
    } catch (error) {
      const problem = limitOf(error) ?? { kind: error instanceof ListTooLong ? "listFull" : "notStored" }
      for (const { photo } of storing) onProblem(photo, problem)
      ended ||= ENDS_ALL.includes(problem.kind)
    }
  }

  for (const [i, photo] of photos.entries()) {
    if (ended || signal.aborted) break
    onStart(photo, i + 1)
    const result = await upload(photo, signal).catch(() => ({ kind: "failed" }) as const)
    if (result.kind !== "ok") {
      if (signal.aborted) break
      onProblem(photo, result)
      ended = ENDS_ALL.includes(result.kind)
      continue
    }
    // Immich keeps the date of a photo it had already, so the month comes from there.
    const now = await read(result.id).catch(() => null)
    if (now && !now.shows) {
      onProblem(photo, { kind: "hidden" })
      continue
    }
    const month = monthOf(dateTaken(now?.photo ?? photo))
    open.push({ photo, uploaded: { photo: result.id, month, ready: now?.ready ?? false } })
    if (open.length === STORED_AT_ONCE) await storeOpen()
  }
  await storeOpen()
  return done
}
