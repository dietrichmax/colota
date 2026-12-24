import assert from "node:assert/strict"
import { test } from "node:test"
import {
  addedText,
  countingText,
  deleteText,
  elsewhereText,
  mergeText,
  placeStats,
  sameText,
  saveProblem,
  visitText
} from "../web/src/components/features/places/placeText.ts"
import type { NamedPlace } from "../../../packages/shared/src/places.ts"
import { ListTooLong, UnreadableList } from "../web/src/utils/sealedList.ts"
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

test("a place's numbers count from its oldest visit, show the newest as the last one and call the times estimated", () => {
  const older = { ...visit(null), start: START - 86400 * 30, end: START - 86400 * 30 + 3600, date: "2026-10-25" }
  const stats = placeStats([visit(null), older], "2026-12-12")!
  assert.deepEqual(
    stats.map(({ value, label }) => `${value} ${label}`),
    [
      `2 visits since ${dateIn("2026-10-25", { day: "numeric", month: "short" })}`,
      `${dateIn("2026-11-24", { day: "numeric", month: "short" })} last visit, ${clockAt(START)}–${clockAt(START + 34 * 60)}`,
      "1 h 34 min estimated time here",
      "47 min estimated average visit"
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

test("the same place card names the other place and its distance, and its visits once they are counted", () => {
  const markt = { ...office, name: "Cafe Markt" }
  assert.equal(sameText(markt, 17.6, null), "“Cafe Markt” is 18 m away.")
  assert.equal(sameText(markt, 17.6, 0), "“Cafe Markt” is 18 m away and has no visits.")
  assert.equal(sameText(markt, 17.6, 1), "“Cafe Markt” is 18 m away and has 1 visit.")
  assert.equal(sameText(markt, 17.6, 1200), `“Cafe Markt” is 18 m away and has ${(1200).toLocaleString()} visits.`)
})

test("merging says how the kept circle grows and what it does to the visits once they are counted", () => {
  const markt = { ...office, name: "Cafe Markt" }
  const station = { ...office, name: "Station" }
  assert.equal(
    mergeText(office, markt, 139, { keep: 3, merged: 12, losing: [{ place: station, before: 5, after: 4 }] }),
    "Office keeps its name and counts visits within 139 m instead of 75 m, and Cafe Markt goes. It then has 12 visits instead of 3. Station then has 4 visits instead of 5."
  )
  // A circle that already covers the other one stays as it is, and a count that stays the same says nothing.
  assert.equal(
    mergeText(office, markt, 75, { keep: 0, merged: 0, losing: [] }),
    "Office keeps its name and its 75 m, and Cafe Markt goes."
  )
  assert.equal(mergeText(office, markt, 75, null), "Office keeps its name and its 75 m, and Cafe Markt goes.")
})

test("a new place at a named stay says it takes every nearer stay, on every day, so This wasn't doesn't read as fixing one visit", () => {
  assert.equal(
    elsewhereText("Office"),
    "Every stay within the distance below gets this name, on every day. Office keeps the stays nearer to it."
  )
})

test("a full list says to delete a place, because trying again can't help", () => {
  assert.equal(saveProblem(new ListTooLong()), "Your list of places is full. Delete a place and try again.")
  assert.equal(saveProblem(new UnreadableList()), "Your places couldn't be opened, so nothing was saved.")
  assert.equal(saveProblem(new Error("offline")), "Saving didn't work. Try again.")

  assert.equal(saveProblem(new ListTooLong(), "Merging", "merged"), saveProblem(new ListTooLong()))
  assert.equal(
    saveProblem(new UnreadableList(), "Merging", "merged"),
    "Your places couldn't be opened, so nothing was merged."
  )
  assert.equal(saveProblem(new Error("offline"), "Merging", "merged"), "Merging didn't work. Try again.")
})
