import assert from "node:assert/strict"
import { test } from "node:test"
import {
  clearOf,
  NEXT_POSITION,
  settle,
  sheetHeight,
  type SheetPosition
} from "../web/src/components/ui/sheetPosition.ts"

const ROOM = 700
const half = sheetHeight("half", ROOM)
const down = sheetHeight("down", ROOM)

test("presses alone reach the whole list, the map alone and back, for who can't drag", () => {
  const seen: SheetPosition[] = ["half"]
  for (let i = 0; i < 3; i++) seen.push(NEXT_POSITION[seen.at(-1)!])
  assert.deepEqual(seen, ["half", "up", "down", "half"])
})

test("a sheet let go at rest stays at the nearest position", () => {
  assert.equal(settle(half + 20, ROOM, 0), "half")
  assert.equal(settle(half - 20, ROOM, 0), "half")
  assert.equal(settle(ROOM - 20, ROOM, 0), "up")
  assert.equal(settle(down + 20, ROOM, 0), "down")
})

test("a flick takes it one position on, however short the way", () => {
  assert.equal(settle(half + 5, ROOM, 1), "up")
  assert.equal(settle(half - 5, ROOM, -1), "down")
  assert.equal(settle(down + 5, ROOM, 1), "half", "not past half to the whole list")
  assert.equal(settle(ROOM - 5, ROOM, -1), "half", "not past half to the map alone")
})

test("a flick against an end stays there", () => {
  assert.equal(settle(ROOM, ROOM, 1), "up")
  assert.equal(settle(down, ROOM, -1), "down")
})

test("the map is fitted above the sheet, and one pulled up counts as half open, which it is once the map shows", () => {
  assert.deepEqual(clearOf("half", ROOM, 48), { top: 48, bottom: half + 48 })
  assert.deepEqual(clearOf("up", ROOM, 48), clearOf("half", ROOM, 48))
  assert.deepEqual(clearOf(null, ROOM, 48), { top: 48, bottom: 48 })
})

test("a low window leaves room between the edges, without which MapLibre would not move the map at all", () => {
  const { top, bottom } = clearOf("half", 150, 48)
  assert.ok(150 - top - bottom > 0)
})
