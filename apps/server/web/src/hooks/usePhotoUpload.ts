/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useRef, useState } from "react"
import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import { readDays } from "../api/history.ts"
import { readUploaded, uploadPhoto } from "../api/immich.ts"
import { pointsOf } from "../history/day.ts"
import type { Point } from "../history/points.ts"
import { addDays, EARLIEST_DATE } from "../history/range.ts"
import { readOpenTrash, type TrashEntry, withoutTrash } from "../history/trash.ts"
import { type NewPhoto, readNewPhoto } from "../photos/newPhoto.ts"
import type { PhotoSource } from "../photos/photoAccess.ts"
import { type Uploaded, uploadPhotos, type UploadProblem } from "../photos/uploadPhotos.ts"
import { readOnce } from "../utils/readOnce.ts"

const MAX_BYTES = 100 * 1024 * 1024

/** A chosen file, with what was read from it once that is done. */
export type UploadRow = { file: File; image: string; photo: NewPhoto | null; problem: UploadProblem | null }

const isSame = (a: File, b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified

/** The files chosen for a place and their upload. `store` adds the uploaded photos to it. */
export function usePhotoUpload(
  recoveryKey: Uint8Array,
  place: NamedPlace,
  source: PhotoSource,
  addsLocation: boolean,
  store: (photos: Uploaded[]) => Promise<void>
) {
  const [rows, setRows] = useState<UploadRow[]>([])
  const [skipped, setSkipped] = useState(0)
  /** The number of the photo that is being uploaded and of all in this run. */
  const [progress, setProgress] = useState<{ number: number; total: number } | null>(null)
  const [uploaded, setUploaded] = useState(0)
  const reading = useRef(Promise.resolve())
  const trash = useRef<Promise<TrashEntry[]> | null>(null)
  // Files chosen together are often from one day.
  const day = useRef<{ date: string; points: Point[] } | null>(null)
  const run = useRef<AbortController | null>(null)
  const images = useRef(new Set<string>())

  useEffect(
    () => () => {
      run.current?.abort()
      for (const image of images.current) URL.revokeObjectURL(image)
    },
    []
  )

  const patch = (file: File, fields: Partial<UploadRow>) =>
    setRows((rows) => rows.map((row) => (row.file === file ? { ...row, ...fields } : row)))
  const remove = (files: readonly File[]) => setRows((rows) => rows.filter(({ file }) => !files.includes(file)))

  async function pointsAround(date: string): Promise<Point[]> {
    // No history starts earlier, and the server has no days before 1970.
    if (date < EARLIEST_DATE) return []
    if (day.current?.date !== date) {
      const range = { from: addDays(date, -1), to: addDays(date, 1) }
      const [{ points }, trashed] = await Promise.all([
        pointsOf(recoveryKey, range, (from, to) => readDays(from, to)),
        readOnce(trash, () => readOpenTrash(recoveryKey))
      ])
      day.current = { date, points: withoutTrash(points, trashed) }
    }
    return day.current!.points
  }

  const read = (file: File) => readNewPhoto(file, place, addsLocation, pointsAround)

  function add(files: readonly File[]) {
    const fresh = files.filter(
      (file, i) => !rows.some((row) => isSame(row.file, file)) && files.findIndex((other) => isSame(other, file)) === i
    )
    const small = fresh.filter(({ size }) => size > 0 && size <= MAX_BYTES)
    setSkipped(fresh.length - small.length)
    setUploaded(0)
    setRows([
      ...rows,
      ...small.map((file) => {
        const image = URL.createObjectURL(file)
        images.current.add(image)
        return { file, image, photo: null, problem: null }
      })
    ])
    for (const file of small) {
      // One after the other, so only one file is in memory whole.
      reading.current = reading.current.then(async () => {
        const photo = await read(file).catch(() => null)
        if (photo) return patch(file, { photo })
        remove([file])
        setSkipped((count) => count + 1)
      })
    }
  }

  async function upload(photo: NewPhoto, signal: AbortSignal) {
    const again = photo.location.from === "unread" ? await read(photo.file) : photo
    if (!again) return { kind: "failed" } as const
    if (again.location.from === "unread") return again.location.limit ?? ({ kind: "noTrack" } as const)
    const { file, takenAt, location } = again
    return uploadPhoto(
      source,
      file,
      { name: file.name, takenAt, ...("at" in location && { location: location.at }) },
      signal
    )
  }

  /** Uploads every photo of the list and returns how many went well and how many are left. */
  async function start(): Promise<{ done: number; left: number }> {
    const photos = rows.flatMap(({ photo }) => photo ?? [])
    run.current = new AbortController()
    setSkipped(0)
    setUploaded(0)
    const done = await uploadPhotos(
      photos,
      { upload, read: (id) => readUploaded(source, id), store },
      {
        onStart: ({ file }, number) => {
          patch(file, { problem: null })
          setProgress({ number, total: photos.length })
        },
        onStored: (photos) => remove(photos.map(({ file }) => file)),
        onProblem: ({ file }, problem) => patch(file, { problem })
      },
      run.current.signal
    )
    setProgress(null)
    setUploaded(done)
    return { done, left: photos.length - done }
  }

  return {
    rows,
    skipped,
    progress,
    /** How many photos the last run uploaded. */
    uploaded,
    add,
    remove,
    start,
    stop: () => run.current?.abort()
  }
}

export type PhotoUploads = ReturnType<typeof usePhotoUpload>
