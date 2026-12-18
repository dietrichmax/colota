import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import type { Point } from "../web/src/history/points.ts"
import { timelineOf } from "../web/src/history/timeline.ts"
import { mergeTrips, splitAt, stampEdits, TRIP_EDIT_LIST } from "../web/src/history/tripEditing.ts"
import { type EditNote, storeWithUndo } from "../web/src/hooks/useTripEdits.ts"
import { fromBase64 } from "../web/src/history/bytes.ts"
import { blockKeyOf } from "../web/src/history/keys.ts"
import { PLACE_LIST } from "../web/src/places/placeList.ts"
import { openList, sealList } from "../web/src/utils/sealedList.ts"
import {
  BOUNDARY_ACTION_RULE,
  EMPTY_EDITS,
  editListOf,
  type TripEdit,
  withEdits
} from "../../../packages/shared/src/tripEdits.ts"
import { BOUNDARY_ACTION_MERGE, BOUNDARY_ACTION_SPLIT } from "../../../packages/shared/src/trips.ts"

const HOME = [52.52, 13.405]
const OFFICE = [52.545, 13.36]
const START = Date.UTC(2026, 10, 30, 5) / 1000
const minute = (m: number) => START + m * 60
const EDITED = minute(600)

const point = (m: number, [lat, lon]: number[]) =>
  ({ at: minute(m), lat: Math.round(lat * 1e7), lon: Math.round(lon * 1e7), zoneName: "Europe/Berlin" }) as Point

/** At home, a drive to the office from minute 60 to 90 with a point a minute, then at the office. */
function day(): Point[] {
  const points = [0, 20, 40].map((m) => point(m, HOME))
  for (let m = 60; m <= 90; m++) {
    const f = (m - 60) / 30
    points.push(point(m, [HOME[0] + (OFFICE[0] - HOME[0]) * f, HOME[1] + (OFFICE[1] - HOME[1]) * f]))
  }
  points.push(...[110, 130].map((m) => point(m, OFFICE)))
  return points
}

const tripsOf = (points: Point[], edits: TripEdit[]) =>
  timelineOf(points, [], edits).entries.flatMap((entry) =>
    entry.kind === "trip" ? [[entry.trip.startTime - START, entry.trip.endTime - START].map((s) => s / 60)] : []
  )

const edit = (before: number, action: TripEdit["action"], at = EDITED): TripEdit => ({
  before: minute(before),
  after: minute(before + 1),
  action,
  at
})

test("a split from the browser's list starts a trip mid-drive, where the phone's blocks have no edit", () => {
  assert.deepEqual(tripsOf(day(), [edit(74, BOUNDARY_ACTION_SPLIT)]), [
    [60, 74],
    [75, 90]
  ])
})

test("the list's edit wins over the one a block carries, and rule leaves the boundary to the 15 minute gap again", () => {
  const points = day()
  const split = points.findIndex((point) => point.at === minute(75))
  points[split] = { ...points[split], edit: { before: minute(74), action: BOUNDARY_ACTION_SPLIT } }

  assert.equal(tripsOf(points, []).length, 2)
  assert.deepEqual(tripsOf(points, [edit(74, BOUNDARY_ACTION_MERGE)]), [[60, 90]])
  assert.deepEqual(tripsOf(points, [edit(74, BOUNDARY_ACTION_RULE)]), [[60, 90]])
})

const stamped = (edits: Omit<TripEdit, "at">[]) => edits.map((edit) => ({ ...edit, at: EDITED }))

test("an undo counts over the edit it replaces, also when the phone that stored that edit runs ahead", () => {
  const phone = withEdits(EMPTY_EDITS, [edit(74, BOUNDARY_ACTION_SPLIT, EDITED + 600)])
  const { at, ...undone } = edit(74, BOUNDARY_ACTION_RULE)

  const undo = stampEdits(phone, [undone], EDITED)

  assert.deepEqual(undo, [edit(74, BOUNDARY_ACTION_RULE, EDITED + 601)])
  assert.deepEqual(withEdits(phone, undo).edits, undo)
  assert.deepEqual(stampEdits(EMPTY_EDITS, [undone], at), [edit(74, BOUNDARY_ACTION_RULE)])
})

const tripEntries = (points: Point[], edits: TripEdit[]) =>
  timelineOf(points, [], edits).entries.flatMap((entry) => (entry.kind === "trip" ? [entry.trip] : []))

/** `day` with a second drive back home from minute 150 to 180, after the stop at the office. */
function twoDrives(): Point[] {
  const points = day()
  for (let m = 150; m <= 180; m++) {
    const f = (m - 150) / 30
    points.push(point(m, [OFFICE[0] + (HOME[0] - OFFICE[0]) * f, OFFICE[1] + (HOME[1] - OFFICE[1]) * f]))
  }
  return points
}

test("rule over a phone's merge across 20 minute gaps splits there again, as the trip rule does", () => {
  const points = twoDrives()
  for (const [before, after] of [
    [90, 110],
    [110, 130],
    [130, 150]
  ]) {
    const at = points.findIndex((point) => point.at === minute(after))
    points[at] = { ...points[at], edit: { before: minute(before), action: BOUNDARY_ACTION_MERGE } }
  }
  const rule = [90, 110, 130].map((before) => ({ ...edit(before, BOUNDARY_ACTION_RULE), after: minute(before + 20) }))

  assert.deepEqual(tripsOf(points, []), [[60, 180]])
  assert.deepEqual(tripsOf(points, rule), [
    [60, 90],
    [150, 180]
  ])
})

test("splitting mid-drive and undoing it leaves the day as the trip rule cut it", () => {
  const points = day()
  const index = points.findIndex((point) => point.at === minute(75))
  const { track, edits } = timelineOf(points)
  const split = splitAt(track, index, edits)
  const list = withEdits(EMPTY_EDITS, stamped(split.edits))

  assert.deepEqual(tripsOf(points, list.edits), [
    [60, 74],
    [75, 90]
  ])
  const undone = withEdits(list, stamped(split.undo))
  assert.deepEqual(undone.edits, [edit(74, BOUNDARY_ACTION_RULE)])
  assert.deepEqual(tripsOf(points, undone.edits), [[60, 90]])
})

test("merging joins two drives across every gap of the stop between them, and undo brings both back", () => {
  const points = twoDrives()
  const [there, back] = tripEntries(points, [])
  const { track, edits } = timelineOf(points)
  const merge = mergeTrips(track, there, back, edits)
  const list = withEdits(EMPTY_EDITS, stamped(merge.edits))

  assert.deepEqual(
    merge.edits.map(({ before, after }) => [before, after].map((at) => (at - START) / 60)),
    [
      [90, 110],
      [110, 130],
      [130, 150]
    ]
  )
  assert.deepEqual(tripsOf(points, list.edits), [[60, 180]])
  assert.deepEqual(tripsOf(points, withEdits(list, stamped(merge.undo)).edits), [
    [60, 90],
    [150, 180]
  ])
})

test("undo writes back the edit a block carried, so merging over a phone's split and undoing it splits there again", () => {
  const points = day()
  const at = points.findIndex((point) => point.at === minute(75))
  points[at] = { ...points[at], edit: { before: minute(74), action: BOUNDARY_ACTION_SPLIT } }
  const [first, second] = tripEntries(points, [])
  const { track, edits } = timelineOf(points)
  const merge = mergeTrips(track, first, second, edits)
  const list = withEdits(EMPTY_EDITS, stamped(merge.edits))

  assert.deepEqual(tripsOf(points, list.edits), [[60, 90]])
  assert.deepEqual(stamped(merge.undo), [edit(74, BOUNDARY_ACTION_SPLIT)])
  assert.deepEqual(tripsOf(points, withEdits(list, stamped(merge.undo)).edits), [
    [60, 74],
    [75, 90]
  ])
})

test("of two entries for one boundary the later edit counts, and of two in the same second the later one listed", () => {
  const list = editListOf({
    edits: [
      edit(74, BOUNDARY_ACTION_MERGE, EDITED + 5),
      edit(74, BOUNDARY_ACTION_SPLIT, EDITED),
      edit(80, BOUNDARY_ACTION_SPLIT, EDITED),
      edit(80, BOUNDARY_ACTION_RULE, EDITED)
    ]
  })!

  assert.deepEqual(list.edits, [edit(74, BOUNDARY_ACTION_MERGE, EDITED + 5), edit(80, BOUNDARY_ACTION_RULE)])
})

test("a reader skips entries that break FORMATS.md and a writer keeps them, so a newer app's entries survive", () => {
  const unknown = { before: minute(10), after: minute(11), action: 3, at: EDITED }
  const list = editListOf({
    edits: [
      unknown,
      "not an entry",
      { ...edit(20, BOUNDARY_ACTION_SPLIT), after: minute(20) },
      { ...edit(30, BOUNDARY_ACTION_SPLIT), at: 946_684_799 },
      { ...edit(40, BOUNDARY_ACTION_SPLIT), device: "a newer app's field" },
      edit(74, BOUNDARY_ACTION_SPLIT)
    ],
    note: "a newer app's field"
  })!
  assert.deepEqual(list.edits, [edit(40, BOUNDARY_ACTION_SPLIT), edit(74, BOUNDARY_ACTION_SPLIT)])

  const undone = withEdits(list, [edit(74, BOUNDARY_ACTION_RULE, EDITED + 60)])

  assert.deepEqual(undone.fields.note, "a newer app's field")
  assert.deepEqual(undone.entries.slice(0, 5), list.entries.slice(0, 5))
  assert.deepEqual(undone.entries.slice(5), [edit(74, BOUNDARY_ACTION_RULE, EDITED + 60)])
  assert.deepEqual(undone.edits, [edit(40, BOUNDARY_ACTION_SPLIT), edit(74, BOUNDARY_ACTION_RULE, EDITED + 60)])
})

test("a writer keeps one entry per boundary, so editing one again doesn't grow the list", () => {
  let list = EMPTY_EDITS
  for (const [i, action] of [BOUNDARY_ACTION_SPLIT, BOUNDARY_ACTION_RULE, BOUNDARY_ACTION_SPLIT].entries()) {
    list = withEdits(list, [edit(74, action as TripEdit["action"], EDITED + i)])
  }

  assert.deepEqual(list.entries, [edit(74, BOUNDARY_ACTION_SPLIT, EDITED + 2)])
})

test("the list opens under the block key with its own label, and the places list doesn't pass for it", async () => {
  const key = await blockKeyOf(new Uint8Array(32).fill(7))
  const list = withEdits(EMPTY_EDITS, [edit(74, BOUNDARY_ACTION_SPLIT)])
  const sealed = await sealList(key, TRIP_EDIT_LIST, list)

  assert.deepEqual((await openList(key, TRIP_EDIT_LIST, sealed))!.edits, list.edits)
  assert.equal(await openList(key, PLACE_LIST, sealed), null)
  assert.equal(await openList(key, TRIP_EDIT_LIST, await sealList(key, PLACE_LIST, PLACE_LIST.empty)), null)
  assert.deepEqual(await openList(key, TRIP_EDIT_LIST, null), EMPTY_EDITS)
})

test("the browser opens the trip edits of the test vectors, a merge and a rule", async () => {
  const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8"))
  const key = await blockKeyOf(fromBase64(fixture.seed.seed))
  const list = (await openList(key, TRIP_EDIT_LIST, fixture.tripEdits.bytes))!

  assert.deepEqual(list.edits, fixture.tripEdits.fields.edits)
  assert.deepEqual(
    list.edits.map((edit) => edit.action),
    [BOUNDARY_ACTION_MERGE, BOUNDARY_ACTION_RULE]
  )
})

test("a store that fails says so without Undo, and an undo that fails offers itself again, so no edit gets stuck", async () => {
  const change = { edits: [edit(74, BOUNDARY_ACTION_SPLIT)], undo: [edit(74, BOUNDARY_ACTION_RULE)] }
  const notes: (EditNote | null)[] = []
  const show = (note: EditNote | null) => notes.push(note)

  assert.equal(await storeWithUndo(() => Promise.reject(new Error("offline")), change, "Trip split", show), false)
  assert.equal(notes.at(-1)?.message, "Saving didn't work. Try again.")
  assert.equal(notes.at(-1)?.undo, undefined)

  const stored: TripEdit["action"][][] = []
  let fail = true
  const store = async (edits: Omit<TripEdit, "at">[]) => {
    if (edits[0].action === BOUNDARY_ACTION_RULE && fail) throw new Error("offline")
    stored.push(edits.map(({ action }) => action))
  }
  assert.equal(await storeWithUndo(store, change, "Trip split", show), true)
  assert.equal(notes.at(-1)?.message, "Trip split")

  await notes.at(-1)!.undo!()
  assert.equal(notes.at(-1)?.message, "Saving didn't work. Try again.")
  fail = false
  await notes.at(-1)!.undo!()
  assert.deepEqual(stored, [[BOUNDARY_ACTION_SPLIT], [BOUNDARY_ACTION_RULE]])
  assert.equal(notes.at(-1), null)
})
