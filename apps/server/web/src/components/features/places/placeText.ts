/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { placeAt } from "../../../../../../../packages/shared/src/stays.ts"
import { formatDate, spanOf } from "../../../history/range.ts"
import type { StepProgress } from "../../../history/readHistory.ts"
import type { NamedPlace } from "../../../../../../../packages/shared/src/places.ts"
import type { HistoryStay } from "../../../places/visits.ts"
import { duration, endOf, startOf, stayTitle } from "../history/entryText.ts"

const localDate = (seconds: number) => new Date(seconds * 1000).toLocaleDateString("en-CA")

const dayText = (date: string, today: string) => spanOf({ from: date, to: date }, today)

const timeOf = (visit: HistoryStay) => `${startOf(visit)}–${endOf(visit)}`

export const namedOn = (place: NamedPlace) =>
  `Named by you on ${formatDate(localDate(place.added), { day: "numeric", month: "short", year: "numeric" })}`

export const addedText = (place: NamedPlace, today: string) => dayText(localDate(place.added), today)

export const countingText = (progress: StepProgress | null) =>
  `Counting visits in your history${progress?.total ? `, ${Math.floor((progress.done / progress.total) * 100)}%` : ""}`

/** A visit's row: its day, its time and length, and where the trip there started, if that day shows it. */
export function visitText(visit: HistoryStay, places: readonly NamedPlace[], today: string) {
  const { date, before } = visit
  const year = date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric"
  return {
    day: formatDate(date, { weekday: "short", day: "numeric", month: "short", year }),
    time: timeOf(visit),
    length: duration(visit.end - visit.start),
    from: before && `from ${stayTitle({ place: before.place, name: placeAt(before, places)?.name ?? null })}`
  }
}

/** The place in numbers, null before its first visit. */
export function placeStats(visits: readonly HistoryStay[], today: string) {
  if (!visits.length) return null
  const [last, first] = [visits[0], visits[visits.length - 1]]
  const spent = visits.reduce((sum, visit) => sum + visit.end - visit.start, 0)
  return [
    {
      value: visits.length.toLocaleString(),
      label: `${visits.length === 1 ? "visit" : "visits"} since ${dayText(first.date, today)}`
    },
    { value: dayText(last.date, today), label: `last visit, ${timeOf(last)}` },
    { value: duration(spent), label: "time spent here" },
    { value: duration(spent / visits.length), label: "average visit" }
  ]
}

/** What deleting a place does to the history, by its visits, null while they are counted. */
export function deleteText(visits: number | null) {
  const stays =
    visits === null
      ? " Its stays show as numbered places again."
      : visits === 0
        ? ""
        : visits === 1
          ? " The visit shows as a numbered place again."
          : ` The ${visits.toLocaleString()} visits show as numbered places again.`
  return `Your history stays as it is.${stays}`
}

export const unreadableText = (count: number) =>
  `${count === 1 ? "1 part" : `${count.toLocaleString()} parts`} of your history couldn't be opened, so visits there are missing.`
