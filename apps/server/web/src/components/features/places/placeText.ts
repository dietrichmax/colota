/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { formatDate, spanOf } from "../../../history/range.ts"
import { viewerDate, weekdayDate } from "../../../utils/dates.ts"
import { ListTooLong, UnreadableList } from "../../../utils/sealedList.ts"
import type { StepProgress } from "../../../history/readHistory.ts"
import type { NamedPlace } from "../../../../../../../packages/shared/src/places.ts"
import type { Visit } from "../../../places/visits.ts"
import { duration, line, stayTitle, timesOf } from "../history/entryText.ts"

const dayText = (date: string, today: string) => spanOf({ from: date, to: date }, today)

/** "Named Dec 5, 2026 · within 50 m" under a place's name. */
export const namedOn = (place: NamedPlace) =>
  line(
    `Named ${formatDate(viewerDate(new Date(place.added * 1000)), { day: "numeric", month: "short", year: "numeric" })}`,
    `within ${place.radius} m`
  )

/** When a place in the list was last visited, by its visits, null while they are counted. */
export const lastVisitText = (visits: readonly Visit[] | null, today: string) =>
  !visits ? "…" : visits.length ? `last visit ${dayText(visits[0].date, today)}` : "no visits yet"

export const elsewhereText = (name: string) =>
  `Every stay within the distance below gets this name, on every day. ${name} keeps the stays nearer to it.`

export const countText = (places: number) => (places === 1 ? "1 place" : `${places.toLocaleString()} places`)

export const countingText = (progress: StepProgress | null) =>
  `Counting visits in your history${progress?.total ? `, ${Math.floor((progress.done / progress.total) * 100)}%` : ""}`

/** A visit's row: its day, its time with where the trip there started, if that day shows it, and its length. Only the times stay on one line. */
export const visitText = (visit: Visit, today: string) => ({
  day: weekdayDate(visit.date, today),
  sub: `${line(timesOf(visit))}${visit.before ? `\u00a0· from ${stayTitle(visit.before)}` : ""}`,
  length: duration(visit.end - visit.start)
})

/** The place in numbers, null before its first visit. */
export function placeStats(visits: readonly Visit[]) {
  if (!visits.length) return null
  const spent = visits.reduce((sum, visit) => sum + visit.end - visit.start, 0)
  return [
    { value: visits.length.toLocaleString(), label: visits.length === 1 ? "visit" : "visits" },
    { value: duration(spent), label: "in total" },
    { value: duration(spent / visits.length), label: "on average" }
  ]
}

/** Why a change to the places wasn't saved. */
export function saveProblem(error: unknown, failed = "Saving", done = "saved"): string {
  if (error instanceof UnreadableList) return `Your places couldn't be opened, so nothing was ${done}.`
  if (error instanceof ListTooLong) return "Your list of places is full. Delete a place and try again."
  return `${failed} didn't work. Try again.`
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

const visitCount = (visits: number) =>
  visits === 0 ? "no visits" : visits === 1 ? "1 visit" : `${visits.toLocaleString()} visits`

/** The card that asks whether `other` is the same place, with its visits once they are counted. */
export const sameText = (other: NamedPlace, distance: number, visits: number | null) =>
  `“${other.name}” is ${Math.round(distance)} m away${visits === null ? "" : ` and has ${visitCount(visits)}`}.`

/** The visits of the kept place now and after a merge, and of each other place the grown circle takes some from. */
export type MergeCounts = {
  keep: number
  merged: number
  losing: { place: NamedPlace; before: number; after: number }[]
}

const thenHas = (name: string, before: number, after: number) =>
  before === after ? "" : ` ${name} then has ${visitCount(after)} instead of ${before.toLocaleString()}.`

/** What merging `other` into `keep` at `radius` does, and with the visits counted, what it does to them. */
export function mergeText(keep: NamedPlace, other: NamedPlace, radius: number, counts: MergeCounts | null) {
  const circle =
    radius === keep.radius
      ? `${keep.name} keeps its name and its ${radius} m`
      : `${keep.name} keeps its name and counts visits within ${radius} m instead of ${keep.radius} m`
  const visits =
    counts &&
    [
      thenHas("It", counts.keep, counts.merged),
      ...counts.losing.map(({ place, before, after }) => thenHas(place.name, before, after))
    ].join("")
  return `${circle}, and ${other.name} goes.${visits ?? ""}`
}
