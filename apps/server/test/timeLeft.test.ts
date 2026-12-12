import assert from "node:assert/strict"
import { test } from "node:test"
import { secondsLeft, timeLeftText } from "../web/src/utils/timeLeft.ts"

test("the time left follows the pace since the start, and waits for enough of it", () => {
  const start = { at: 0, done: 1000 }

  assert.equal(secondsLeft(start, 1100, 2000, 10_000), null, "under 15 s says too little")
  assert.equal(secondsLeft(start, 1000, 2000, 60_000), null, "no pace yet")
  assert.equal(Math.round(secondsLeft(start, 1500, 2000, 60_000)!), 60)
  assert.equal(timeLeftText(30), "Less than a minute left.")
  assert.equal(timeLeftText(61), "About 2 min left.")
  assert.equal(timeLeftText(3 * 3600), "About 3 h left.")
})
