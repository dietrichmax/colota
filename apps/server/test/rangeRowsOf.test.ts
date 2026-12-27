import assert from "node:assert/strict"
import { test } from "node:test"
import { dayRows, monthRows } from "../web/src/components/features/history/rangeRowsOf.ts"
import type { RangeDays } from "../web/src/history/rangeDays.ts"

/** Days with an hour at each place, a number for one without a name. */
const daysAt = (places: Record<string, (string | number)[]>) =>
  ({
    days: Object.entries(places).map(([date, names]) => ({
      date,
      trips: 2,
      timeline: {
        distance: 4000,
        moving: 600,
        entries: names.map((at) => ({
          kind: "stay",
          name: typeof at === "string" ? at : null,
          place: typeof at === "number" ? at : 1,
          start: 0,
          end: 3600
        }))
      }
    }))
  }) as unknown as RangeDays

const WEEK = { from: "2026-12-07", to: "2026-12-13" }
const found = daysAt({ "2026-12-08": ["Home", "Studio", "Café", 1, 2], "2026-12-09": [], "2026-12-10": ["Home"] })
const [monday, tuesday, wednesday] = dayRows(WEEK, found, false)

test("a day without points keeps its row, without a distance, so a gap in the week shows as one", () => {
  assert.equal(dayRows(WEEK, found, false).length, 7)
  assert.equal(monday.meters, null)
  assert.match(monday.label, /no points/)
})

test("a day cut in the middle of a trip has no stay to name and says its trips", () => {
  assert.equal(wednesday.text, "2 trips")
})

test("a short row names two places and counts every other one, with a name or not, so none goes missing", () => {
  const [, short] = dayRows(WEEK, found, true)
  assert.equal(short.text, "Studio, Café")
  assert.equal(short.more, "+3")
  assert.equal(tuesday.more, undefined)
  assert.match(short.label, /Home.1.h.0.min, \+2.unnamed/)
})

test("a month names its places over all its days", () => {
  const year = { from: "2026-01-01", to: "2026-12-31" }
  const rows = monthRows(year, daysAt({ "2026-12-08": ["Home", "Studio"], "2026-12-09": ["Home"], "2026-12-10": [1] }))
  assert.equal(rows[11].text, "3 days · Studio, Home")
  assert.equal(rows[11].more, "+1")
  assert.equal(rows[0].meters, null)
})
