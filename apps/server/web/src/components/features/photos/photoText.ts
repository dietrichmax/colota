/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Photo } from "../../../api/immich.ts"
import type { Entry } from "../../../history/timeline.ts"
import type { Visit } from "../../../places/visits.ts"
import { dateOf, formatDate } from "../../../history/range.ts"
import { clock, duration, timesOf } from "../history/entryText.ts"

/** The camera's clock time, which `takenAt` holds as UTC. */
export const timeText = ({ takenAt }: Photo) => clock(takenAt, "UTC")

/** "Fri, 11 December 2026, 08:44". */
export function takenText(photo: Photo): string {
  const date = dateOf(Math.floor(photo.takenAt / 86_400))
  const day = formatDate(date, { weekday: "short", day: "numeric", month: "long", year: "numeric" })
  return `${day}, ${timeText(photo)}`
}

export const countText = (photos: number) => (photos === 1 ? "1 photo" : `${photos.toLocaleString()} photos`)

/** "Fri, 11 December", with the year only when it isn't this one, and "35 min", over the photos of a visit. */
export const visitTexts = ({ date, start, end }: Visit, today: string) => ({
  day: formatDate(date, {
    weekday: "short",
    day: "numeric",
    month: "long",
    year: date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric"
  }),
  length: duration(end - start)
})

export const duringText = (entry: Entry) =>
  `Taken ${entry.kind === "stay" ? "during your visit" : "on your trip"}, ${timesOf(entry)}`
