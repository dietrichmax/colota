/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import {
  BOUNDARY_ACTION_RULE,
  EMPTY_EDITS,
  type EditList,
  editListOf,
  type TripEdit
} from "../../../../../packages/shared/src/tripEdits.ts"
import {
  BOUNDARY_ACTION_MERGE,
  BOUNDARY_ACTION_SPLIT,
  type BoundaryAction,
  boundaryKey,
  gapsBetweenTrips,
  type Trip
} from "../../../../../packages/shared/src/trips.ts"
import { type ListKind } from "../utils/sealedList.ts"
import type { TrackPoint } from "./timeline.ts"

export const TRIP_EDIT_LIST: ListKind<EditList> = {
  path: "trip-edits",
  field: "edits",
  label: "colota/trip-edits/v1",
  empty: EMPTY_EDITS,
  listOf: editListOf
}

/** A list edit before it is stored, which gives it its time. */
export type BoundaryEdit = Omit<TripEdit, "at">

/**
 * `edits` at `now`, or a second after the list's edit at their boundary where that is later, so each counts over the
 * edit it replaces even when the phone that stored that one runs ahead.
 */
export function stampEdits(list: EditList, edits: BoundaryEdit[], now: number): TripEdit[] {
  const held = new Map(list.edits.map(({ before, after, at }) => [boundaryKey(before, after), at]))
  return edits.map((edit) => ({
    ...edit,
    at: Math.max(now, (held.get(boundaryKey(edit.before, edit.after)) ?? 0) + 1)
  }))
}

/** The list edits of a split or merge and those that put each of its boundaries back as it was, `rule` where none was. */
export type TripChange = { edits: BoundaryEdit[]; undo: BoundaryEdit[] }

function changeOf(
  boundaries: { before: number; after: number }[],
  action: BoundaryAction,
  overrides: Map<string, BoundaryAction>
): TripChange {
  return {
    edits: boundaries.map(({ before, after }) => ({ before, after, action })),
    undo: boundaries.map(({ before, after }) => ({
      before,
      after,
      action: overrides.get(boundaryKey(before, after)) ?? BOUNDARY_ACTION_RULE
    }))
  }
}

/** Starts a new trip at `track[index]`; `overrides` are the edits the day is cut by now. */
export const splitAt = (track: TrackPoint[], index: number, overrides: Map<string, BoundaryAction>) =>
  changeOf([{ before: track[index - 1].timestamp, after: track[index].timestamp }], BOUNDARY_ACTION_SPLIT, overrides)

/** Joins `earlier` and `later` into one trip, across every boundary between them that splits now. */
export const mergeTrips = (track: TrackPoint[], earlier: Trip, later: Trip, overrides: Map<string, BoundaryAction>) =>
  changeOf(
    gapsBetweenTrips(track, earlier, later, overrides).map((gap) => ({
      before: gap.before_timestamp,
      after: gap.after_timestamp
    })),
    BOUNDARY_ACTION_MERGE,
    overrides
  )
