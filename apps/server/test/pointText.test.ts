import assert from "node:assert/strict"
import { test } from "node:test"
import { pointCountingText, unreadablePointsText } from "../web/src/components/features/history/pointText.ts"

test("while the history is read the row shows how far it got and that the server's limit holds it up", () => {
  assert.equal(pointCountingText(null), "Counting…")
  assert.equal(pointCountingText({ done: 0, total: 0, waitSeconds: null }), "Counting…")
  assert.equal(pointCountingText({ done: 62, total: 124, waitSeconds: null }), "Counting… 50%")
  assert.equal(pointCountingText({ done: 93, total: 124, waitSeconds: 30 }), "Counting… 75%, waiting 30 s")
})

test("parts of the history that don't open are named, since their points are missing from the count", () => {
  assert.equal(
    unreadablePointsText(1),
    "1 part of your history couldn't be opened, so points are missing from the count."
  )
  assert.equal(
    unreadablePointsText(1200),
    `${(1200).toLocaleString()} parts of your history couldn't be opened, so points are missing from the count.`
  )
})
