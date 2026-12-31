/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Photo } from "../../../api/immich.ts"
import type { Entry } from "../../../history/timeline.ts"
import type { Visit } from "../../../places/visits.ts"
import { formatDate } from "../../../history/range.ts"
import { dateTaken } from "../../../photos/photosByVisit.ts"
import { clock, duration, timesOf } from "../history/entryText.ts"

/** The camera's clock time, which `takenAt` holds as UTC. */
export const timeText = ({ takenAt }: Pick<Photo, "takenAt">) => clock(takenAt, "UTC")

/** "Fri, 11 December 2026, 08:44". */
export function takenText(photo: Pick<Photo, "takenAt">): string {
  const day = formatDate(dateTaken(photo), { weekday: "short", day: "numeric", month: "long", year: "numeric" })
  return `${day}, ${timeText(photo)}`
}

/** A month such as `2026-12` in words. */
export const monthText = (month: string) => formatDate(`${month}-01`, { month: "long", year: "numeric" })

export const countText = (photos: number) => (photos === 1 ? "1 photo" : `${photos.toLocaleString()} photos`)

/** "Fri, 11 December", with the year only when it isn't this one, over the photos of that date. */
export const dayText = (date: string, today: string, weekday: "short" | "long" = "short") =>
  formatDate(date, {
    weekday,
    day: "numeric",
    month: "long",
    year: date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric"
  })

export const lengthText = ({ start, end }: Visit) => duration(end - start)

export const hereText = (visit: Visit) => `you were here ${timesOf(visit)}`

export const duringText = (entry: Entry) =>
  `Taken ${entry.kind === "stay" ? "during your visit" : "on your trip"}, ${timesOf(entry)}`
