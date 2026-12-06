import assert from "node:assert/strict"
import { test } from "node:test"
import { appliable, markedOf, outOfReach, pickDay, rangeError } from "../web/src/history/customRange.ts"

const TODAY = "2026-12-06"
const empty = { first: "", last: "", hovered: null }

test("two clicks make a range in either order, and a third starts a new one, so a wrong first click is undone by clicking on", () => {
  const started = pickDay(empty, "2026-11-20")
  assert.deepEqual(started, { first: "2026-11-20", last: "", hovered: "2026-11-20" })
  assert.deepEqual(pickDay(started, "2026-11-10"), { first: "2026-11-10", last: "2026-11-20", hovered: null })
  const done = pickDay(started, "2026-11-25")
  assert.deepEqual(done, { first: "2026-11-20", last: "2026-11-25", hovered: null })
  assert.deepEqual(pickDay(done, "2026-10-01"), { first: "2026-10-01", last: "", hovered: "2026-10-01" })
})

test("while the last day is open the calendar offers only days the server would load, at most 31 days and none ahead", () => {
  const open = { first: "2026-11-01", last: "", hovered: null }
  assert.equal(outOfReach(open, "2026-12-01", TODAY), false)
  assert.equal(outOfReach(open, "2026-12-02", TODAY), true)
  assert.equal(outOfReach(open, "2026-10-02", TODAY), false)
  assert.equal(outOfReach(open, "2026-10-01", TODAY), true)
  assert.equal(outOfReach(empty, "2026-12-07", TODAY), true)
  assert.equal(outOfReach({ first: "2026-11-01", last: "2026-11-05", hovered: null }, "2025-01-01", TODAY), false)
})

test("the preview follows the pointer but never draws a range that can't be picked", () => {
  assert.equal(markedOf(empty, TODAY), null)
  const open = { first: "2026-11-10", last: "", hovered: "2026-11-03" }
  assert.deepEqual(markedOf(open, TODAY), { from: "2026-11-03", to: "2026-11-10" })
  assert.deepEqual(markedOf({ ...open, hovered: "2026-12-20" }, TODAY), { from: "2026-11-10", to: "2026-11-10" })
  assert.deepEqual(markedOf({ first: "2026-11-10", last: "2026-11-12", hovered: "2026-11-30" }, TODAY), {
    from: "2026-11-10",
    to: "2026-11-12"
  })
})

test("typed dates say what is wrong, and say nothing while a field is still empty", () => {
  const typed = (first: string, last: string) => rangeError({ first, last, hovered: null }, TODAY)
  assert.equal(typed("2026-11-01", ""), null)
  assert.equal(typed("1999-12-31", ""), "Dates start in 2000.")
  assert.equal(typed("", "2026-12-07"), "A date can't be in the future.")
  assert.equal(typed("2026-11-10", "2026-11-09"), "The end date is before the start date.")
  assert.equal(typed("2026-11-01", "2026-12-01"), null)
  assert.equal(typed("2026-11-01", "2026-12-02"), "A range spans at most 31 days.")
})

test("Apply takes a range only once both dates are there and fine, so it never loads more than the cap", () => {
  assert.equal(appliable({ first: "2026-11-01", last: "", hovered: null }, TODAY), null)
  assert.equal(appliable({ first: "2026-11-01", last: "2026-12-02", hovered: null }, TODAY), null)
  assert.deepEqual(appliable({ first: TODAY, last: TODAY, hovered: null }, TODAY), { from: TODAY, to: TODAY })
})
