import assert from "node:assert/strict"
import { test } from "node:test"
import { dayMark } from "../web/src/history/dayMark.ts"

const TODAY = "2026-12-16"
const mark = (date: string, ...days: string[]) => dayMark(date, TODAY, new Set(days))

test("a past day is marked by whether it has points", () => {
  assert.equal(mark("2026-12-15", "2026-12-15"), "recorded")
  assert.equal(mark("2026-12-14", "2026-12-15"), "empty")
})

test("today is never called empty, since its points can still lie on the UTC day before", () => {
  assert.equal(mark(TODAY, "2026-12-15"), null)
  assert.equal(mark(TODAY, TODAY), "recorded")
})

test("a day still to come gets no mark, though west of UTC it can already hold points", () => {
  assert.equal(mark("2026-12-17", "2026-12-17"), null)
})

test("no day is marked while the days with points are unknown", () => {
  assert.equal(dayMark("2026-12-14", TODAY, null), null)
})
