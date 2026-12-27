import assert from "node:assert/strict"
import { test } from "node:test"
import { ago, dayOf } from "../web/src/utils/dates.ts"

const NOW = Date.UTC(2026, 11, 5, 14)
const before = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

test("the last contact reads in minutes and hours within a day, then as a date", () => {
  assert.equal(ago(before(0), NOW), "just now")
  assert.equal(ago(before(-3), NOW), "just now", "a browser clock behind the server's doesn't say in 3 min")
  assert.equal(ago(before(2), NOW), "2 min ago")
  assert.equal(ago(before(100), NOW), "1 h ago")
  assert.equal(ago(before(60 * 30), NOW), `on ${dayOf(before(60 * 30))}`)
})
