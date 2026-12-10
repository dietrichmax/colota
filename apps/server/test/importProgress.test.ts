import assert from "node:assert/strict"
import { test } from "node:test"
import { monthRows, secondsLeft, timeLeftText } from "../web/src/import/progress.ts"

const inFile = new Map([
  ["2024-01", 10],
  ["2024-03", 4],
  ["2024-02", 6]
])

test("each month shows what Colota Server holds of it, newest first, once a file reports", () => {
  const tallies = new Map([
    [0, new Map([["2024-01", { held: 4, imported: 6 }]])],
    [1, new Map([["2024-02", { held: 0, imported: 3 }]])]
  ])

  assert.deepEqual(monthRows(inFile, tallies, false), [
    { month: "2024-03", inFile: 4, onServer: 0, check: "waiting" },
    { month: "2024-02", inFile: 6, onServer: 3, check: "importing" },
    { month: "2024-01", inFile: 10, onServer: 10, check: "same" }
  ])
})

test("a month short of the file's count once the import ended says so instead of waiting", () => {
  const tallies = new Map([[0, new Map([["2024-01", { held: 0, imported: 9 }]])]])

  assert.equal(monthRows(inFile, tallies, true).at(-1)!.check, "differs")
})

test("the time left follows the pace since the import went on, and waits for enough of it", () => {
  const start = { at: 0, done: 1000 }

  assert.equal(secondsLeft(start, 1100, 2000, 10_000), null, "under 15 s says too little")
  assert.equal(secondsLeft(start, 1000, 2000, 60_000), null, "no pace yet")
  assert.equal(Math.round(secondsLeft(start, 1500, 2000, 60_000)!), 60)
  assert.equal(timeLeftText(30), "Less than a minute left.")
  assert.equal(timeLeftText(61), "About 2 min left.")
  assert.equal(timeLeftText(3 * 3600), "About 3 h left.")
})
