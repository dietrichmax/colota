import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { beforeEach, mock, test } from "node:test"
import { type MapProblem, watchStyle } from "../web/src/components/features/map/watchStyle.ts"

const log = mock.method(console, "error", () => {})
beforeEach(() => log.mock.resetCalls())

function watched() {
  const map = new EventEmitter()
  const shown: { problem: MapProblem } = { problem: null }
  watchStyle(map as unknown as Parameters<typeof watchStyle>[0], (problem) => (shown.problem = problem))
  return {
    shown,
    fail: () => map.emit("error", { error: new Error("no answer") }),
    emit: (event: "styledataloading" | "style.load") => map.emit(event)
  }
}

test("a map without a style has a problem until one loads, and says that it tries again meanwhile", () => {
  const { shown, fail, emit } = watched()
  fail()
  assert.equal(shown.problem, "failed", "there is nothing to draw the trips on")
  emit("styledataloading")
  assert.equal(shown.problem, "retrying")
  fail()
  assert.equal(shown.problem, "failed")
  emit("styledataloading")
  emit("style.load")
  assert.equal(shown.problem, null)
})

test("a missing tile is no problem, since the trips stay on the map", () => {
  const { shown, fail, emit } = watched()
  emit("style.load")
  fail()
  assert.equal(shown.problem, null)
  assert.equal(log.mock.callCount(), 1, "MapLibre stops logging errors once something listens")
})

test("switching to a layer shows no problem unless its style fails", () => {
  const { shown, fail, emit } = watched()
  emit("style.load")
  emit("styledataloading")
  assert.equal(shown.problem, null)
  fail()
  assert.equal(shown.problem, "failed")
})

test("another error while the style loads doesn't leave the message on a map that works", () => {
  const { shown, fail, emit } = watched()
  fail()
  emit("style.load")
  assert.equal(shown.problem, null)
})
