import assert from "node:assert/strict"
import { test } from "node:test"
import type { NamedPlace } from "../../../packages/shared/src/places.ts"
import { findPlaces, placeRows } from "../web/src/places/placeRows.ts"
import type { Visit } from "../web/src/places/visits.ts"

const place = (name: string): NamedPlace => ({
  id: name,
  name,
  latitude: 52.5,
  longitude: 13.4,
  radius: 75,
  added: 1
})

/** Visits newest first, by when they started. */
const visitsAt = (...starts: number[]) => starts.map((start) => ({ start }) as Visit)

const places = ["office", "Café am Markt", "Gym", "Home", "Lake"].map(place)
const visits = new Map([
  ["office", visitsAt(90, 50, 10)],
  ["Café am Markt", visitsAt(70)],
  ["Gym", visitsAt(95)],
  ["Home", visitsAt(80, 60, 40, 20)]
])

const names = (rows: { place: NamedPlace }[]) => rows.map((row) => row.place.name)

test("the places a person goes to most come first, and as many visits go by name", () => {
  assert.deepEqual(names(placeRows(places, visits, "visits")), ["Home", "office", "Café am Markt", "Gym", "Lake"])
})

test("the places visited last come first, and one never visited comes at the end", () => {
  assert.deepEqual(names(placeRows(places, visits, "recent")), ["Gym", "office", "Home", "Café am Markt", "Lake"])
})

test("names sort as people read them, without case", () => {
  assert.deepEqual(names(placeRows(places, visits, "name")), ["Café am Markt", "Gym", "Home", "Lake", "office"])
})

test("while the visits are counted no place claims to have none, and the order is by name", () => {
  const rows = placeRows(places, null, "visits")
  assert.ok(rows.every((row) => row.visits === null))
  assert.deepEqual(names(rows), ["Café am Markt", "Gym", "Home", "Lake", "office"])
  assert.deepEqual(placeRows([place("Lake")], visits, "visits")[0].visits, [])
})

test("a search finds a name without its case and accents", () => {
  const found = (query: string) => findPlaces(places, query).map(({ name }) => name)
  assert.deepEqual(found(" CAFE "), ["Café am Markt"])
  assert.deepEqual(found("m"), ["Café am Markt", "Gym", "Home"])
  assert.deepEqual(found("zoo"), [])
  assert.deepEqual(found(""), ["office", "Café am Markt", "Gym", "Home", "Lake"])
})
