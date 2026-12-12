import assert from "node:assert/strict"
import { test } from "node:test"
import { exportProgressText, paceFrom } from "../web/src/components/features/history/exportCardProgress.ts"

const START = { at: 0, done: 0 }

test("a long export says how much time is left once its pace is known, so a big account doesn't look stuck", () => {
  const halfway = { done: 50, total: 100, waitSeconds: null, points: 9000 }

  assert.equal(exportProgressText(halfway, START, 120_000), "Exporting… 50%. About 2 min left. Keep this page open.")
  assert.equal(
    exportProgressText(halfway, START, 10_000),
    "Exporting… 50%. Keep this page open.",
    "10 s in, a guess would jump around"
  )
  assert.equal(exportProgressText(null, START, 120_000), "Exporting… 0%. Keep this page open.")
})

test("empty years before the first point don't count toward the pace, so a sparse start doesn't promise the end too early", () => {
  const empty = { done: 4500, total: 4700, waitSeconds: null, points: 0 }
  const dense = { done: 4531, total: 4700, waitSeconds: null, points: 1200 }

  const pace = paceFrom(paceFrom(START, empty, 5_000), dense, 65_000)

  assert.deepEqual(pace, { at: 5_000, done: 4500 })
  assert.equal(exportProgressText(dense, pace, 65_000), "Exporting… 96%. About 6 min left. Keep this page open.")
  assert.equal(
    exportProgressText(dense, START, 65_000),
    "Exporting… 96%. Less than a minute left. Keep this page open.",
    "counted from the start, the empty years read as nearly done"
  )
})

test("while the server's limit holds the export, the line says why it waits instead of a time left", () => {
  assert.equal(
    exportProgressText({ done: 50, total: 100, waitSeconds: 30, points: 9000 }, START, 120_000),
    "The server limits how fast history is read. Going on in 30 s."
  )
})
