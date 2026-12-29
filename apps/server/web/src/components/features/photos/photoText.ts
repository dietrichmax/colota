/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Photo } from "../../../api/immich.ts"
import type { Entry } from "../../../history/timeline.ts"
import { dateOf, formatDate } from "../../../history/range.ts"
import { clock, timesOf } from "../history/entryText.ts"

/** The camera's clock time, which `takenAt` holds as UTC. */
export const timeText = ({ takenAt }: Photo) => clock(takenAt, "UTC")

/** "Fri, 11 December 2026, 08:44". */
export function takenText(photo: Photo): string {
  const date = dateOf(Math.floor(photo.takenAt / 86_400))
  const day = formatDate(date, { weekday: "short", day: "numeric", month: "long", year: "numeric" })
  return `${day}, ${timeText(photo)}`
}

export const duringText = (entry: Entry) =>
  `Taken ${entry.kind === "stay" ? "during your visit" : "on your trip"}, ${timesOf(entry)}`
