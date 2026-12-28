import assert from "node:assert/strict"
import { test } from "node:test"
import { afterPause, monthRows } from "../web/src/import/progress.ts"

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
    { month: "2024-03", inFile: 4, onServer: 0, short: false },
    { month: "2024-02", inFile: 6, onServer: 3, short: false },
    { month: "2024-01", inFile: 10, onServer: 10, short: false }
  ])
})

test("a month short of the file's count says so once the import ended", () => {
  const tallies = new Map([[0, new Map([["2024-01", { held: 0, imported: 9 }]])]])

  assert.equal(monthRows(inFile, tallies, true).at(-1)!.short, true)
})

test("points stored before a pause stay imported when their file is read again", () => {
  const before = new Map([["2024-01", { held: 2, imported: 6 }]])

  assert.deepEqual([...afterPause(before, new Map())], [...before], "the count doesn't fall back at first")
  const again = new Map([
    ["2024-01", { held: 8, imported: 2 }],
    ["2024-02", { held: 1, imported: 3 }]
  ])
  assert.deepEqual(
    [...afterPause(before, again)],
    [
      ["2024-01", { held: 2, imported: 8 }],
      ["2024-02", { held: 1, imported: 3 }]
    ]
  )
  assert.deepEqual(afterPause(undefined, again), again)
})
