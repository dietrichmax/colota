/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { NewPhoto } from "../../../photos/newPhoto.ts"
import type { UploadProblem } from "../../../photos/uploadPhotos.ts"
import { tooManyAttempts } from "../../../utils/tooManyAttempts.ts"
import { timeText } from "./photoText.ts"

/** What happens with the location of a photo and where its date is from, before it is uploaded. */
export function newPhotoText(photo: NewPhoto, place: string): string {
  const { from } = photo.location
  const date = photo.fileDate ? "Has no date, so this is the file's. " : ""
  if (from === "own") return `${date}Has a location. It stays as it is.`
  if (from === "none") return `${date}No location.`
  if (from === "track") return `No location. Colota adds where you were at ${timeText(photo)}.`
  if (from === "unread") return "No location. Colota couldn't load where you were and tries again when uploading."
  return photo.fileDate
    ? `${date}No location. Colota adds the center of ${place}.`
    : `No location, and your history has none for that time. Colota adds the center of ${place}.`
}

const PROBLEMS = {
  tooLarge: "Too large for this server.",
  rejected: "Immich didn't accept this photo. Your storage there may be full.",
  refused: "Your API key can't upload photos anymore.",
  changed: "The connection to Immich changed. Reload the page.",
  hidden: "In Immich already, but in the trash or archive there.",
  noTrack: "Loading where you were didn't work. Try again.",
  failed: "Uploading didn't work. Try again."
}

export function problemText(problem: UploadProblem, place: string): string {
  if (problem.kind === "limited") return tooManyAttempts(problem.retryAfterSeconds)
  if (problem.kind === "notStored") return `In Immich now, but adding it to ${place} didn't work. Try again.`
  if (problem.kind === "listFull")
    return "In Immich now, but you can't add more photos to places. Remove some you added before."
  return PROBLEMS[problem.kind]
}

export const skippedText = (files: number) =>
  `${files === 1 ? "1 file was" : `${files.toLocaleString()} files were`} left out. Colota uploads JPEG, HEIC, PNG and WebP up to 100 MB.`
