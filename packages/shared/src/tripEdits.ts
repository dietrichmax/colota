/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type BoundaryAction, boundaryKey } from "./trips.ts"

/** No edit at the boundary: the trip rule decides, as it did before the first edit. Undo writes it. */
export const BOUNDARY_ACTION_RULE = 2

/** One entry of the account's trip edits (FORMATS.md, Trip Edits), in Unix seconds. */
export type TripEdit = {
  before: number
  after: number
  action: BoundaryAction | typeof BOUNDARY_ACTION_RULE
  at: number
}

type Fields = Record<string, unknown>

/**
 * The list as it opened. `entries` keeps the stored `edits` array as it is, unknown fields and entries this reader
 * skips included, so a write keeps what a newer app added; `edits` are the ones it takes, one per boundary.
 */
export type EditList = { fields: Fields; entries: unknown[]; edits: TripEdit[] }

export const EMPTY_EDITS: EditList = { fields: {}, entries: [], edits: [] }

const YEAR_2000 = 946_684_800

const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const whole = (value: unknown, min: number) => Number.isSafeInteger(value) && (value as number) >= min

function editOf(entry: unknown): TripEdit | null {
  if (!isObject(entry)) return null
  const { before, after, action, at } = entry
  const valid =
    whole(before, YEAR_2000) &&
    whole(after, (before as number) + 1) &&
    (action === 0 || action === 1 || action === BOUNDARY_ACTION_RULE) &&
    whole(at, YEAR_2000)
  return valid ? { before: before as number, after: after as number, action, at: at as number } : null
}

/** Each boundary's edit a reader takes: the latest by `at`, and of two at the same second the later in the list. */
function latest(entries: unknown[]): TripEdit[] {
  const byBoundary = new Map<string, TripEdit>()
  for (const entry of entries) {
    const edit = editOf(entry)
    if (!edit) continue
    const key = boundaryKey(edit.before, edit.after)
    if (edit.at >= (byBoundary.get(key)?.at ?? 0)) byBoundary.set(key, edit)
  }
  return [...byBoundary.values()]
}

/** The list in the parsed JSON `fields`, or null when it isn't one. */
export function editListOf(fields: unknown): EditList | null {
  if (!isObject(fields) || !Array.isArray(fields.edits)) return null
  return { fields, entries: fields.edits, edits: latest(fields.edits) }
}

/** The list with `edits` in place of every entry a reader takes for their boundaries; what it skips stays. */
export function withEdits(list: EditList, edits: TripEdit[]): EditList {
  const changed = new Set(edits.map((edit) => boundaryKey(edit.before, edit.after)))
  const kept = list.entries.filter((entry) => {
    const edit = editOf(entry)
    return !edit || !changed.has(boundaryKey(edit.before, edit.after))
  })
  const entries = [...kept, ...edits.map(({ before, after, action, at }) => ({ before, after, action, at }))]
  return { ...list, entries, edits: latest(entries) }
}

/**
 * The edits the blocks carry with the list's on top: a list edit replaces a block's at the same boundary, and `rule`
 * leaves the boundary to the trip rule.
 */
export function withListEdits(
  blockEdits: Map<string, BoundaryAction>,
  edits: readonly TripEdit[]
): Map<string, BoundaryAction> {
  const merged = new Map(blockEdits)
  for (const { before, after, action } of edits) {
    if (action === BOUNDARY_ACTION_RULE) merged.delete(boundaryKey(before, after))
    else merged.set(boundaryKey(before, after), action)
  }
  return merged
}
