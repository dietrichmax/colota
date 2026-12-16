import assert from "node:assert/strict"
import { test } from "node:test"
import type { NamedPlace } from "../../../packages/shared/src/places.ts"
import { BY_NAME, matchingPlaces, nextSort, placeRows } from "../web/src/places/placeRows.ts"

const place = (name: string, radius: number, added: number): NamedPlace => ({
  id: name,
  name,
  latitude: 52.5,
  longitude: 13.4,
  radius,
  added
})

const places = [place("office", 100, 3), place("Café am Markt", 75, 2), place("Gym", 75, 4), place("Home", 75, 1)]
const visits = new Map([
  ["office", [1, 2, 3]],
  ["Café am Markt", [1]],
  ["Gym", [1]],
  ["Home", [1, 2, 3, 4, 5]]
])

const names = (rows: { place: NamedPlace }[]) => rows.map((row) => row.place.name)

test("names sort as people read them, without case, and a search finds a name without its accents", () => {
  assert.deepEqual(names(placeRows(places, visits, BY_NAME)), ["Café am Markt", "Gym", "Home", "office"])
  assert.deepEqual(names(placeRows(matchingPlaces(places, " CAFE "), visits, BY_NAME)), ["Café am Markt"])
  assert.deepEqual(matchingPlaces(places, "zoo"), [])
})

test("sorting a search result leaves the map's matches in source order", () => {
  const matches = matchingPlaces(places, "e")
  assert.deepEqual(names(placeRows(matches, visits, BY_NAME)), ["Café am Markt", "Home", "office"])
  assert.deepEqual(matches, [places[0], places[1], places[3]])
  assert.equal(matchingPlaces(places, " "), places)
})

test("a number column starts with the most, ties go by name, and clicking it again turns it around", () => {
  const byVisits = nextSort(BY_NAME, "visits")
  assert.deepEqual(byVisits, { key: "visits", direction: "descending" })
  assert.deepEqual(names(placeRows(places, visits, byVisits)), ["Home", "office", "Gym", "Café am Markt"])
  assert.deepEqual(names(placeRows(places, visits, nextSort(byVisits, "visits"))), [
    "Café am Markt",
    "Gym",
    "office",
    "Home"
  ])
  assert.deepEqual(names(placeRows(places, visits, nextSort(BY_NAME, "added"))), [
    "Gym",
    "office",
    "Café am Markt",
    "Home"
  ])
  assert.deepEqual(nextSort(byVisits, "name"), BY_NAME)
})

test("while the visits are counted every place shows none yet and the order stays by name", () => {
  const rows = placeRows(places, null, nextSort(BY_NAME, "visits"))
  assert.deepEqual(
    rows.map((row) => row.visits),
    [null, null, null, null]
  )
  assert.deepEqual(names(rows), ["office", "Home", "Gym", "Café am Markt"])
})
