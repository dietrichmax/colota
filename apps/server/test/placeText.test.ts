import assert from "node:assert/strict"
import { test } from "node:test"
import {
  countingText,
  deleteText,
  elsewhereText,
  lastVisitText,
  mergeText,
  namedOn,
  placeStats,
  sameText,
  saveProblem,
  visitText
} from "../web/src/components/features/places/placeText.ts"
import type { NamedPlace } from "../../../packages/shared/src/places.ts"
import { ListTooLong, UnreadableList } from "../web/src/utils/sealedList.ts"
import type { Visit } from "../web/src/places/visits.ts"

const START = Date.UTC(2026, 10, 24, 11, 18) / 1000
const dateIn = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, { ...options, timeZone: "UTC" })
const clockAt = (seconds: number) =>
  new Date(seconds * 1000).toLocaleTimeString(undefined, { timeStyle: "short", timeZone: "Europe/Berlin" })

const stay = (latitude: number, place: number | null, name: string | null = null) => ({
  kind: "stay" as const,
  start: START - 3600,
  end: START,
  startZone: "Europe/Berlin",
  endZone: "Europe/Berlin",
  latitude,
  longitude: 13.4,
  place,
  name
})

const visit = (before: Visit["before"]): Visit => ({
  ...stay(52.6, 2),
  start: START,
  end: START + 34 * 60,
  date: "2026-11-24",
  before
})

const office: NamedPlace = { id: "o", name: "Office", latitude: 52.5, longitude: 13.4, radius: 75, added: START }

const nbsp = (text: string) => text.replaceAll(" ", "\u00a0")

test("a place's line says when it was named and how far it reaches", () => {
  const named = dateIn("2026-11-24", { day: "numeric", month: "short", year: "numeric" })
  assert.equal(namedOn(office), `${nbsp(`Named ${named}`)}\u00a0· ${nbsp("within 75 m")}`)
})

test("the list shows a place's newest visit, with its year only when it isn't this one", () => {
  const visits = [visit(null), { ...visit(null), date: "2026-10-25" }]
  const day = { day: "numeric", month: "short" } as const
  assert.equal(lastVisitText(visits, "2026-12-12"), `last visit ${dateIn("2026-11-24", day)}`)
  assert.equal(lastVisitText(visits, "2027-01-02"), `last visit ${dateIn("2026-11-24", { ...day, year: "numeric" })}`)
  assert.equal(lastVisitText([], "2026-12-12"), "no visits yet")
  assert.equal(lastVisitText(null, "2026-12-12"), "…")
})

test("a visit names where its trip started by the place there, or its number when that place has no name", () => {
  const time = nbsp(`${clockAt(START)}–${clockAt(START + 34 * 60)}`)
  assert.deepEqual(visitText(visit(stay(52.5, null, "Office")), "2026-12-12"), {
    day: dateIn("2026-11-24", { weekday: "short", day: "numeric", month: "short" }),
    sub: `${time}\u00a0· from Office`,
    length: "34 min"
  })
  assert.equal(visitText(visit(stay(52.7, 3)), "2026-12-12").sub, `${time}\u00a0· from Place 3`)
  // The day's first stay began before the day did, so the day doesn't show where it came from.
  assert.equal(visitText(visit(null), "2026-12-12").sub, time)
})

test("the count of visits says how far it got", () => {
  assert.equal(countingText(null), "Counting visits in your history")
  assert.equal(countingText({ done: 31, total: 77, waitSeconds: null }), "Counting visits in your history, 40%")
})

test("a place's numbers add up all its visits and their average", () => {
  const older = { ...visit(null), start: START - 86400 * 30, end: START - 86400 * 30 + 3600, date: "2026-10-25" }
  const texts = (visits: Visit[]) => placeStats(visits)!.map(({ value, label }) => `${value} ${label}`)
  assert.deepEqual(texts([visit(null), older]), ["2 visits", "1 h 34 min in total", "47 min on average"])
  assert.equal(texts([older])[0], "1 visit")
  assert.equal(placeStats([]), null)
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
