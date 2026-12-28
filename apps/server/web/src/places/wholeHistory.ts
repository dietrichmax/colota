/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { TripEdit } from "../../../../../packages/shared/src/tripEdits.ts"
import type { StoredDay } from "../api/history.ts"
import { dateOf, dayNumber } from "../history/range.ts"
import { type HistorySources, readHistory, type StepProgress } from "../history/readHistory.ts"
import type { Trashed } from "../history/trash.ts"
import { type HistoryStay, stayCollector } from "./visits.ts"

/**
 * What the stays and points come from: the hashes of each UTC day's blocks, the trash and the account's trip edits, null
 * when their list doesn't open.
 */
export type HistoryState = { days: Map<number, string>; trash: Trashed[]; edits: TripEdit[] | null }

/** The state from an answer without blocks; of the trash only what hides points, so emptying it changes nothing here. */
export const historyState = (days: StoredDay[], trash: Trashed[], edits: TripEdit[] | null): HistoryState => ({
  days: new Map(days.map(({ day, inventory }) => [day, inventory.map(({ hash }) => hash).join()])),
  trash: trash.map(({ content, trashedAt }) => ({ content, trashedAt })),
  edits
})

/**
 * The stays of the whole history, which Places counts visits in, its points per UTC day, which Storage counts, and the
 * UTC day of each block that didn't open.
 */
export type WholeHistory = {
  state: HistoryState
  stays: HistoryStay[]
  points: Map<number, number>
  unreadable: number[]
}

export const NOTHING_READ: WholeHistory = {
  state: { days: new Map(), trash: [], edits: [] },
  stays: [],
  points: new Map(),
  unreadable: []
}

const dayOf = (seconds: number) => Math.floor(seconds / 86_400)

function differing<T>(old: T[], now: T[]): T[] {
  const keys = (entries: T[]) => new Set(entries.map((entry) => JSON.stringify(entry)))
  const [before, after] = [keys(old), keys(now)]
  return [
    ...old.filter((entry) => !after.has(JSON.stringify(entry))),
    ...now.filter((entry) => !before.has(JSON.stringify(entry)))
  ]
}

/** The UTC days an entry hides points of; a local date has them from the UTC day before it to the one after. */
const trashedDays = ({ content }: Trashed): number[] =>
  content === null
    ? []
    : content.kind === "days"
      ? [dayNumber(content.from) - 1, dayNumber(content.to) + 1]
      : content.ranges.flat().map(dayOf)

/** The UTC days from the first to the last whose points or trips changed, or null. */
function changedDays(old: HistoryState, now: HistoryState): [number, number] | null {
  const changed = [
    ...[...old.days.keys(), ...now.days.keys()].filter((day) => old.days.get(day) !== now.days.get(day)),
    ...differing(old.trash, now.trash).flatMap(trashedDays),
    ...differing(old.edits ?? [], now.edits ?? []).flatMap(({ before, after }) => [dayOf(before), dayOf(after)])
  ].sort((a, b) => a - b)
  return changed.length ? [changed[0], changed[changed.length - 1]] : null
}

/** `old` brought to `state`: reads the days from the first to the last change, so new points cost a few days. */
export async function readWholeHistory(
  recoveryKey: Uint8Array,
  old: WholeHistory,
  state: HistoryState,
  sources: HistorySources,
  onProgress: (progress: StepProgress) => void,
  signal: AbortSignal
): Promise<WholeHistory> {
  const changed = changedDays(old.state, state)
  const days = [...old.state.days.keys(), ...state.days.keys()].sort((a, b) => a - b)
  const [oldest, newest] = [days[0], days[days.length - 1]]
  // A trash entry or an edit can name days without history.
  if (!changed || !days.length || changed[1] < oldest || changed[0] > newest) return { ...old, state }
  const [first, last] = [Math.max(changed[0], oldest), Math.min(changed[1], newest)]
  // The changed days touch the local dates a day around them, whose points reach another day out.
  const [from, to] = [dateOf(first - 1), dateOf(last + 1)]
  const [firstDay, lastDay] = [Math.max(first - 2, oldest), Math.min(last + 2, newest)]
  const outside = (day: number) => day < firstDay || day > lastDay

  const points = new Map([...old.points].filter(([day]) => outside(day)))
  const collector = stayCollector(state.edits ?? [])
  const { unreadableDays } = await readHistory(
    recoveryKey,
    { firstDay, lastDay, trash: state.trash },
    sources,
    (step) => {
      for (const { at, count = 1 } of step) points.set(dayOf(at), (points.get(dayOf(at)) ?? 0) + count)
      collector.add(step)
    },
    onProgress,
    signal
  )
  const stays = [
    ...old.stays.filter(({ date }) => date < from),
    ...collector.done().filter(({ date }) => date >= from && date <= to),
    ...old.stays.filter(({ date }) => date > to)
  ]
  return { state, stays, points, unreadable: [...old.unreadable.filter(outside), ...unreadableDays] }
}
