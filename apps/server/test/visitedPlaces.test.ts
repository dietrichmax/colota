import assert from "node:assert/strict"
import { test } from "node:test"
import { placesText } from "../web/src/components/features/history/entryText.ts"
import type { RangeDay } from "../web/src/history/rangeDays.ts"
import { usualPlace, visitedPlaces } from "../web/src/history/visitedPlaces.ts"

/** A day of stays, each a name or an unnamed place's number and its hours. */
const day = (date: string, ...stays: [string | number, number][]) =>
  ({
    date,
    timeline: {
      entries: stays.map(([at, hours]) => ({
        kind: "stay",
        name: typeof at === "string" ? at : null,
        place: typeof at === "number" ? at : 1,
        start: 0,
        end: hours * 3600
      }))
    }
  }) as unknown as RangeDay

const names = ({ named }: ReturnType<typeof visitedPlaces>) => named.map(({ name }) => name)

const MONDAY = day("2026-12-07", ["Home", 9], ["Studio", 7], ["Home", 2])
const TUESDAY = day("2026-12-08", ["Home", 10], ["Café", 1], ["Studio", 6])
const SUNDAY = day("2026-12-13", ["Home", 20])
const WEEK = [MONDAY, TUESDAY, SUNDAY]

test("a day leads with where most of its time went, home last, so the row says what sets the day apart", () => {
  assert.deepEqual(names(visitedPlaces([TUESDAY], usualPlace(WEEK))), ["Studio", "Café", "Home"])
  assert.deepEqual(names(visitedPlaces([SUNDAY], usualPlace(WEEK))), ["Home"])
})

test("the usual place is the one on the most days, so one long stay elsewhere doesn't take home's role", () => {
  const away = day("2026-12-14", ["Cabin", 200])
  assert.equal(usualPlace([...WEEK, away]), "Home")
  assert.equal(usualPlace([day("2026-12-07", [1, 3])]), null)
})

test("no place is usual while each was visited on one day, so the longest stay of a single day still leads", () => {
  const only = day("2026-12-07", ["Gym", 1], ["Office", 8])
  assert.deepEqual(names(visitedPlaces([only], usualPlace([only]))), ["Office", "Gym"])
})

test("two stays at a place count as one with their time together", () => {
  assert.deepEqual(visitedPlaces([MONDAY], null).named[0], { name: "Home", seconds: 11 * 3600 })
})

test("places without a name are only counted, each once, since their numbers say nothing in a list", () => {
  const places = visitedPlaces([day("2026-12-07", ["Home", 1], [2, 1], [3, 1], [2, 1])], "Home")
  assert.equal(places.unnamed, 2)
  assert.equal(placesText(places).replaceAll("\u00a0", " "), "Home 1 h 0 min, +2 unnamed")
  assert.equal(placesText({ named: [], unnamed: 2 }), "2 unnamed places")
})
