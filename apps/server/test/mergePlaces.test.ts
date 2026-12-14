import assert from "node:assert/strict"
import { test } from "node:test"
import { placeAt } from "../../../packages/shared/src/stays.ts"
import {
  EMPTY_LIST,
  keptApart,
  type NamedPlace,
  type PlaceList,
  withApart,
  withPlace
} from "../../../packages/shared/src/places.ts"
import { merged, mergedRadius, samePlaceAs } from "../web/src/places/mergePlaces.ts"

// 0.0001° of latitude is about 11.1 m.
const place = (id: string, name: string, north: number, radius: number): NamedPlace => ({
  id: id.padEnd(22, "A"),
  name,
  latitude: 52.5 + north * 0.0001,
  longitude: 13.4,
  radius,
  added: 1796026800
})

const cafe = place("C", "Café am Markt", 0, 50)
const markt = place("M", "Cafe Markt", 8, 50)
const station = place("S", "Station", 40, 100)

const listOf = (...places: NamedPlace[]): PlaceList => places.reduce(withPlace, EMPTY_LIST)
const at = (north: number) => ({ latitude: 52.5 + north * 0.0001, longitude: 13.4 })
const shown = (list: PlaceList) => list.places.map(({ name, radius }) => `${name} ${radius}`)

test("two overlapping places are offered as one, the nearest first, until the user keeps them apart", () => {
  const near = place("N", "Bakery", 6, 25)
  const list = listOf(cafe, markt, near, station)
  assert.deepEqual(samePlaceAs(cafe, list)?.other, near)
  assert.deepEqual(samePlaceAs(cafe, withApart(list, near.id, cafe.id))?.other, markt)
  assert.equal(samePlaceAs(cafe, withApart(withApart(list, near.id, cafe.id), cafe.id, markt.id)), null)
  // Station's circle ends about 290 m short of Café's, so nothing suggests them.
  assert.equal(samePlaceAs(station, listOf(cafe, station)), null)
})

test("after a merge every stay the other place named takes the kept name, and the other is gone", () => {
  const list = listOf(cafe, markt)
  // On the far edge of Cafe Markt's circle, 133 m from Café am Markt.
  const edge = at(12)
  assert.deepEqual(placeAt(edge, list.places), markt)

  const after = merged(list, cafe.id, markt.id)
  assert.deepEqual(shown(after), ["Café am Markt 139"])
  assert.equal(placeAt(edge, after.places)?.id, cafe.id)
  assert.equal(after.places[0].latitude, cafe.latitude)
})

test("a grown circle can take a stay a third place named, since the nearer centre names it", () => {
  // The market hall's wide circle reaches this stay 158 m from its centre; Café am Markt's centre is 131 m away.
  const hall = place("H", "Market hall", 25, 160)
  const stay = { latitude: 52.5 + 11.25 * 0.0001, longitude: 13.40059 }
  const list = listOf(cafe, markt, hall)
  assert.equal(placeAt(stay, list.places)?.id, hall.id)
  assert.equal(placeAt(stay, merged(list, cafe.id, markt.id).places)?.id, cafe.id)
})

test("the kept circle never shrinks and grows at most to 1000 m, the most a place may have", () => {
  assert.equal(mergedRadius({ ...cafe, radius: 500 }, markt), 500)
  assert.equal(mergedRadius(cafe, place("F", "Market hall", 80, 200)), 1000)
})

test("a merge takes the places as the list holds them now, and one gone meanwhile leaves the list as it is", () => {
  const renamed = listOf({ ...cafe, name: "Café", radius: 75 }, markt)
  assert.deepEqual(shown(merged(renamed, cafe.id, markt.id)), ["Café 139"])
  const gone = listOf(cafe)
  assert.equal(merged(gone, cafe.id, markt.id), gone)
})

test("places the user kept apart from the merged one stay apart from the kept one, so the card doesn't ask again", () => {
  const bakery = place("B", "Bakery", 18, 25)
  const after = merged(withApart(listOf(cafe, markt, bakery), markt.id, bakery.id), cafe.id, markt.id)
  assert.equal(keptApart(after, cafe.id, bakery.id), true)
  assert.equal(samePlaceAs(after.places[0], after), null)
})
