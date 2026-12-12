import assert from "node:assert/strict"
import { test } from "node:test"
import { monthRows } from "../web/src/import/progress.ts"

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
