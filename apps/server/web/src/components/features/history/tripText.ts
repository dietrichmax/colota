/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Entry, Stay, TripEntry } from "../../../history/timeline.ts"
import type { SplitBlocked } from "../../../../../../../packages/shared/src/trips.ts"
import { ListTooLong, UnreadableList } from "../../../utils/sealedList.ts"
import { shortDate } from "../../../utils/dates.ts"
import { stayTitle } from "./entryText.ts"

/** A speed in m/s as whole km/h, since the web UI is metric. */
export const speed = (metersPerSecond: number) => `${Math.round(metersPerSecond * 3.6).toLocaleString()} km/h`

/** Over the whole time of the trip, stops included, as the app's Trip detail counts it. */
export const averageSpeed = ({ trip }: TripEntry) =>
  trip.endTime > trip.startTime ? trip.distance / (trip.endTime - trip.startTime) : 0

/** "Fri, Dec 11, 2026 · Home to Office", naming only the stays the trip has on either side. */
export function tripLine(date: string, from: Stay | null, to: Stay | null): string {
  const way =
    from && to
      ? `${stayTitle(from)} to ${stayTitle(to)}`
      : from
        ? `from ${stayTitle(from)}`
        : to && `to ${stayTitle(to)}`
  return [shortDate(date), way].filter(Boolean).join(" · ")
}

/** Where a trip merges with the one before or after it: at the stay between the two. Empty without a neighbour. */
export function mergeHint(entries: Entry[], trip: TripEntry): string {
  const at = entries.indexOf(trip)
  const stayBeside = (step: 1 | -1) => {
    const [stay, next] = [entries[at + step], entries[at + 2 * step]]
    return stay?.kind === "stay" && next?.kind === "trip" ? stayTitle(stay) : null
  }
  const [before, after] = [stayBeside(-1), stayBeside(1)]
  if (before && after) return `To merge it with the trip before or after, open ${before} or ${after}.`
  if (before) return `To merge it with the trip before, open ${before}.`
  return after ? `To merge it with the trip after, open ${after}.` : ""
}

const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]

/** The speed chart's lines in km/h, from 0 to the first one above `max`, which is in m/s. */
export function speedAxis(max: number): number[] {
  const top = max * 3.6
  const step = STEPS.find((step) => top <= 3 * step) ?? Math.ceil(top / 3)
  return Array.from({ length: Math.max(1, Math.ceil(top / step)) + 1 }, (_, i) => i * step)
}

/** Why a split or merge wasn't saved. */
export function editProblem(error: unknown): string {
  if (error instanceof UnreadableList) return "Your trip edits couldn't be opened, so nothing was saved."
  if (error instanceof ListTooLong) return "There are too many trip edits to save another one."
  return "Saving didn't work. Try again."
}

// The app's split.* texts, so both say the same where a split can't go.
export const SPLIT_BLOCKED: Record<SplitBlocked, string> = {
  alreadyBoundary: "This point already starts a trip.",
  tooShort:
    "A split needs at least two points on each side, so the first two and last two points of a trip can't start a new one.",
  tripTooShort: "This trip is too short to split. Splitting makes two trips, and each one needs at least two points."
}
