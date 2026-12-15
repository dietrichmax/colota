import assert from "node:assert/strict"
import { test } from "node:test"
import type { RangeDay } from "../web/src/history/rangeDays.ts"
import { monthsOf } from "../web/src/history/yearMonths.ts"

const day = (date: string, distance: number, moving: number, trips: number) =>
  ({ date, trips, timeline: { entries: [], distance, moving, points: 1, track: [], edits: new Map() } }) as RangeDay

test("a year lists all twelve months, each adding up its own days, so an empty month still shows as one", () => {
  const months = monthsOf({ from: "2026-01-01", to: "2026-12-31" }, [
    day("2026-12-31", 5000, 600, 2),
    day("2026-03-02", 1000, 300, 1),
    day("2026-03-01", 2000, 900, 3)
  ])

  assert.deepEqual(
    months.map((month) => month.month),
    Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}-01`)
  )
  assert.deepEqual(months[2], { month: "2026-03-01", distance: 3000, moving: 1200, trips: 4, days: 2 })
  assert.deepEqual(months[11], { month: "2026-12-01", distance: 5000, moving: 600, trips: 2, days: 1 })
  assert.deepEqual(months[0], { month: "2026-01-01", distance: 0, moving: 0, trips: 0, days: 0 })
})
