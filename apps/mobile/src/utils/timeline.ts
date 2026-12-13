/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { dayEntriesOf, placeAt, placeNumbers, type NamedPlace, type StaySpan } from "@colota/shared"
import type { LocationCoords, Trip } from "../types/global"
import { t } from "../i18n/t"
import { formatTime, spokenDuration } from "./geo"

export type Stay = StaySpan<LocationCoords> & {
  /** The stay's first point's time, which names it across reloads of the day. */
  key: number
  /** The place's number on this day, the same for every stay within 100 m of its first one. */
  number: number
  place: NamedPlace | null
}

export type TimelineEntry = { kind: "trip"; trip: Trip } | { kind: "stay"; stay: Stay }

/** A day's trips with the stays around them, as the browser shows the day, each stay numbered and named. */
export function timelineOf(track: LocationCoords[], trips: Trip[], places: readonly NamedPlace[]): TimelineEntry[] {
  const numberOf = placeNumbers()
  return dayEntriesOf(track, trips).map((entry) =>
    entry.kind === "trip"
      ? entry
      : {
          kind: "stay",
          stay: {
            ...entry.stay,
            key: entry.stay.from.timestamp ?? 0,
            number: numberOf(entry.stay),
            place: placeAt(entry.stay, places)
          }
        }
  )
}

/** The name a stay shows: its named place's, else its number on the day. */
export const stayTitle = (stay: Stay) => stay.place?.name ?? t("history.place", { n: stay.number })

export function stayLabel(stay: Stay): string {
  const from = stay.from.timestamp ?? 0
  const to = stay.to.timestamp ?? 0
  return t("history.stay.a11y", {
    name: stayTitle(stay),
    start: formatTime(from),
    end: formatTime(to),
    duration: spokenDuration(to - from)
  })
}
