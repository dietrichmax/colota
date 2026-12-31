import assert from "node:assert/strict"
import { test } from "node:test"
import { ago, dayOf, monthDate, weekdayDate } from "../web/src/utils/dates.ts"

const NOW = Date.UTC(2026, 11, 5, 14)
const before = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

test("the last contact reads in minutes and hours within a day, then as a date", () => {
  assert.equal(ago(before(0), NOW), "just now")
  assert.equal(ago(before(-3), NOW), "just now", "a browser clock behind the server's doesn't say in 3 min")
  assert.equal(ago(before(2), NOW), "2 min ago")
  assert.equal(ago(before(100), NOW), "1 h ago")
  assert.equal(ago(before(60 * 30), NOW), `on ${dayOf(before(60 * 30))}`)
})

test("a day names its year only when it isn't this one, so an old day can't pass for a recent one", () => {
  for (const text of [weekdayDate, monthDate]) {
    assert.doesNotMatch(text("2026-12-11", "2026-12-28"), /2026/)
    assert.match(text("2025-12-11", "2026-12-28"), /2025/)
  }
})
