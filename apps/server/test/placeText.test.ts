import assert from "node:assert/strict"
import { test } from "node:test"
import {
  addedText,
  countingText,
  deleteText,
  placeStats,
  visitText
} from "../web/src/components/features/places/placeText.ts"
import type { NamedPlace } from "../../../packages/shared/src/places.ts"
import type { HistoryStay } from "../web/src/places/visits.ts"

const START = Date.UTC(2026, 10, 24, 11, 18) / 1000
const dateIn = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, { ...options, timeZone: "UTC" })
const clockAt = (seconds: number) =>
  new Date(seconds * 1000).toLocaleTimeString(undefined, { timeStyle: "short", timeZone: "Europe/Berlin" })

const stay = (latitude: number, place: number) => ({
  kind: "stay" as const,
  start: START - 3600,
  end: START,
  startZone: "Europe/Berlin",
  endZone: "Europe/Berlin",
  latitude,
  longitude: 13.4,
  place,
  name: null
})

const visit = (before: HistoryStay["before"]): HistoryStay => ({
  ...stay(52.6, 2),
  start: START,
  end: START + 34 * 60,
  date: "2026-11-24",
  before
})

const office: NamedPlace = { id: "o", name: "Office", latitude: 52.5, longitude: 13.4, radius: 75, added: START }

test("a date this year leaves its year out, an older one keeps it, so the table reads short", () => {
  assert.equal(addedText(office, "2026-12-12"), dateIn("2026-11-24", { day: "numeric", month: "short" }))
  assert.equal(
    addedText(office, "2027-01-02"),
    dateIn("2026-11-24", { day: "numeric", month: "short", year: "numeric" })
  )
})

test("a visit names where its trip started by the place there, or its number when that place has no name", () => {
  const named = visitText(visit(stay(52.5, 1)), [office], "2026-12-12")
  assert.deepEqual(named, {
    day: dateIn("2026-11-24", { weekday: "short", day: "numeric", month: "short" }),
    time: `${clockAt(START)}–${clockAt(START + 34 * 60)}`,
    length: "34 min",
    from: "from Office"
  })
  assert.equal(visitText(visit(stay(52.7, 3)), [office], "2026-12-12").from, "from Place 3")
  // The day's first stay began before the day did, so the day doesn't show where it came from.
  assert.equal(visitText(visit(null), [office], "2026-12-12").from, null)
})

test("the count of visits says how far it got", () => {
  assert.equal(countingText(null), "Counting visits in your history")
  assert.equal(countingText({ done: 31, total: 77, waitSeconds: null }), "Counting visits in your history, 40%")
})

test("a place's numbers count from its oldest visit, show the newest as the last one and average the time spent", () => {
  const older = { ...visit(null), start: START - 86400 * 30, end: START - 86400 * 30 + 3600, date: "2026-10-25" }
  const stats = placeStats([visit(null), older], "2026-12-12")!
  assert.deepEqual(
    stats.map(({ value, label }) => `${value} ${label}`),
    [
      `2 visits since ${dateIn("2026-10-25", { day: "numeric", month: "short" })}`,
      `${dateIn("2026-11-24", { day: "numeric", month: "short" })} last visit, ${clockAt(START)}–${clockAt(START + 34 * 60)}`,
      "1 h 34 min time spent here",
      "47 min average visit"
    ]
  )
  assert.equal(placeStats([], "2026-12-12"), null)
})

test("deleting a place says its visits stay in the history as numbered places", () => {
  assert.equal(deleteText(12), "Your history stays as it is. The 12 visits show as numbered places again.")
  assert.equal(deleteText(1), "Your history stays as it is. The visit shows as a numbered place again.")
  assert.equal(deleteText(0), "Your history stays as it is.")
  assert.equal(deleteText(null), "Your history stays as it is. Its stays show as numbered places again.")
})
