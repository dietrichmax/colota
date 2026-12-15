import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { concat, frame, fromBase64, text, toBase64 } from "../web/src/history/bytes.ts"
import { blockKeyOf } from "../web/src/history/keys.ts"
import { ListTooLong, openList, sealList } from "../web/src/utils/sealedList.ts"
import { placeAt } from "../../../packages/shared/src/stays.ts"
import { newPlaceId, PLACE_LIST } from "../web/src/places/placeList.ts"
import {
  EMPTY_LIST,
  keptApart,
  type NamedPlace,
  newPlaceTakes,
  withApart,
  withPlace,
  withoutPlace
} from "../../../packages/shared/src/places.ts"

const seed = new Uint8Array(32).fill(7)
const ADDED = 1796026800

const place = (name: string, fields: Partial<NamedPlace> = {}): NamedPlace => ({
  id: newPlaceId(),
  name,
  latitude: 48.1371234,
  longitude: 11.5754321,
  radius: 75,
  added: ADDED,
  ...fields
})

/** A list as another writer seals it, from whatever JSON text a test gives. */
async function sealJson(json: string, size = 1024) {
  const plaintext = new Uint8Array(size).fill(0x20)
  plaintext.set(text.encode(json))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const additionalData = frame([text.encode("colota/places/v1")])
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, await blockKeyOf(seed), plaintext)
  return toBase64(concat(iv, new Uint8Array(sealed)))
}

const stored = (fields: Record<string, unknown>) => ({
  id: "AAAAAAAAAAAAAAAAAAAAAA",
  name: "Home",
  lat: 481371234,
  lon: 115754321,
  radius: 75,
  added: ADDED,
  ...fields
})

test("the browser reads the places of the test vectors", async () => {
  const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8"))
  const list = (await openList(await blockKeyOf(fromBase64(fixture.seed.seed)), PLACE_LIST, fixture.places.bytes))!
  assert.deepEqual(
    list.places,
    fixture.places.fields.places.map(
      ({ lat, lon, ...place }: { lat: number; lon: number; [field: string]: unknown }) => ({
        ...place,
        latitude: lat / 1e7,
        longitude: lon / 1e7
      })
    )
  )
  assert.equal(keptApart(list, list.places[1].id, list.places[0].id), true)
})

test("a list the browser seals opens again with every place, padded so its size shows little", async () => {
  const key = await blockKeyOf(seed)
  const home = place("Home")
  const cafe = place("Café am Markt", { latitude: -33.8688197, longitude: 151.2092955, radius: 150 })
  const sealed = await sealList(key, PLACE_LIST, withPlace(withPlace(EMPTY_LIST, home), cafe))

  assert.equal(fromBase64(sealed).length, 12 + 1024 + 16)
  assert.deepEqual((await openList(key, PLACE_LIST, sealed))!.places, [home, cafe])
})

test("a longer list pads to the next power of two, and one past 256 KiB isn't sealed", async () => {
  const key = await blockKeyOf(seed)
  let list = EMPTY_LIST
  for (let i = 0; i < 20; i++) list = withPlace(list, place(`Place with a long name number ${i}`))
  assert.equal(fromBase64(await sealList(key, PLACE_LIST, list)).length, 12 + 4096 + 16)

  for (let i = 0; i < 2000; i++) list = withPlace(list, place(`Place with a long name number ${i}`))
  await assert.rejects(sealList(key, PLACE_LIST, list), ListTooLong)
})

test("renaming keeps what a newer app stored and changes the entry a reader took, so nothing drops", async () => {
  const key = await blockKeyOf(seed)
  // Before Home comes an entry this browser can't read under the same ID; a reader skips it, so renaming must too.
  const skipped = stored({ radius: 5, note: "a later rule" })
  const json = JSON.stringify({
    places: [
      "a later kind of entry",
      skipped,
      stored({ photo: "abc" }),
      stored({ id: "BBBBBBBBBBBBBBBBBBBBBA", radius: 5 })
    ],
    order: "name"
  })
  const list = (await openList(key, PLACE_LIST, await sealJson(json)))!
  assert.deepEqual(
    list.places.map((place) => place.name),
    ["Home"]
  )

  const renamed = (await openList(
    key,
    PLACE_LIST,
    await sealList(key, PLACE_LIST, withPlace(list, { ...list.places[0], name: "Flat" }))
  ))!
  assert.deepEqual(renamed.fields.order, "name")
  assert.deepEqual(renamed.entries, [
    "a later kind of entry",
    skipped,
    stored({ name: "Flat", photo: "abc" }),
    stored({ id: "BBBBBBBBBBBBBBBBBBBBBA", radius: 5 })
  ])
  assert.deepEqual(
    renamed.places.map((place) => place.name),
    ["Flat"]
  )
})

test("deleting a place removes every entry a reader takes for it, so an older copy under its ID can't come back", async () => {
  const key = await blockKeyOf(seed)
  const skipped = stored({ radius: 5 })
  const json = JSON.stringify({
    places: [stored({}), skipped, stored({ name: "Old home" }), stored({ id: "BBBBBBBBBBBBBBBBBBBBBA", name: "Gym" })]
  })
  const list = (await openList(key, PLACE_LIST, await sealJson(json)))!

  const left = (await openList(
    key,
    PLACE_LIST,
    await sealList(key, PLACE_LIST, withoutPlace(list, "AAAAAAAAAAAAAAAAAAAAAA"))
  ))!
  assert.deepEqual(left.entries, [skipped, stored({ id: "BBBBBBBBBBBBBBBBBBBBBA", name: "Gym" })])
  assert.deepEqual(
    left.places.map((place) => place.name),
    ["Gym"]
  )
})

test("a reader skips each place that breaks a rule of FORMATS.md, and a repeated ID after the first", async () => {
  const key = await blockKeyOf(seed)
  const broken = [
    { id: "AAAAAAAAAAAAAAAAAAAAA" },
    { id: "AAAAAAAAAAAAAAAAAAAAAB" },
    { name: "" },
    { name: "x".repeat(101) },
    { name: "Line\nbreak" },
    { lat: 48.1 },
    { lat: 900_000_001 },
    { lon: -1_800_000_001 },
    { radius: 9 },
    { radius: 1001 },
    { added: 946_684_799 },
    { name: undefined }
  ]
  const json = JSON.stringify({
    places: [
      ...broken.map((fields, i) => stored({ ...fields, id: fields.id ?? `${String(i).padStart(21, "C")}A` })),
      stored({ name: "🏠".repeat(100) }),
      stored({ name: "Second home" })
    ]
  })
  const list = (await openList(key, PLACE_LIST, await sealJson(json, 4096)))!
  assert.deepEqual(
    list.places.map((place) => place.name),
    ["🏠".repeat(100)]
  )
})

test("a list sealed under another key or label doesn't open, and an account without one has none", async () => {
  const sealed = await sealJson(JSON.stringify({ places: [stored({})] }))
  assert.equal(await openList(await blockKeyOf(new Uint8Array(32).fill(8)), PLACE_LIST, sealed), null)
  assert.equal(await openList(await blockKeyOf(seed), PLACE_LIST, await sealJson(JSON.stringify([stored({})]))), null)
  assert.deepEqual(await openList(await blockKeyOf(seed), PLACE_LIST, null), EMPTY_LIST)
})

test("a new place takes a stay inside another place, but not on that place's stored centre, where the first keeps it", () => {
  const office = place("Office", { radius: 200 })
  const stored = (at: { latitude: number; longitude: number }) =>
    withPlace(withPlace(EMPTY_LIST, office), place("Café", at)).places
  const cafe = { latitude: office.latitude + 0.0005, longitude: office.longitude }
  const founding = { latitude: office.latitude + 3e-8, longitude: office.longitude - 3e-8 }
  const pastHalfUnit = { latitude: office.latitude, longitude: office.longitude + 6e-8 }
  for (const [stay, takes] of [
    [cafe, true],
    [founding, false],
    [pastHalfUnit, true]
  ] as const) {
    assert.equal(newPlaceTakes(stay, office), takes)
    assert.equal(placeAt(stay, stored(stay))?.name, takes ? "Café" : "Office")
  }
  assert.equal(newPlaceTakes(cafe, null), true)
})

test("places kept apart stay apart in either order, through a rename and past pairs only a newer app reads", async () => {
  const key = await blockKeyOf(seed)
  const [home, gym, cafe] = ["AAAAAAAAAAAAAAAAAAAAAA", "BBBBBBBBBBBBBBBBBBBBBA", "CCCCCCCCCCCCCCCCCCCCCA"]
  const json = JSON.stringify({
    places: [stored({}), stored({ id: gym, name: "Gym" }), stored({ id: cafe, name: "Cafe" })],
    apart: [[gym, home], "a later kind of pair", [home], [home, cafe, gym]]
  })
  const list = (await openList(key, PLACE_LIST, await sealJson(json)))!

  assert.equal(keptApart(list, home, gym), true)
  assert.equal(keptApart(list, gym, home), true)
  // Only a pair of exactly two IDs counts, so the three-ID entry keeps nothing apart here.
  assert.equal(keptApart(list, home, cafe), false)
  assert.equal(withApart(list, home, gym), list)

  const apart = (await openList(key, PLACE_LIST, await sealList(key, PLACE_LIST, withApart(list, cafe, home))))!
  assert.deepEqual(apart.fields.apart, [[gym, home], "a later kind of pair", [home], [home, cafe, gym], [cafe, home]])
  assert.equal(keptApart(apart, home, cafe), true)

  const renamed = withPlace(apart, { ...apart.places[0], name: "Flat" })
  assert.equal(keptApart(renamed, home, cafe), true)
  assert.equal(keptApart(withApart(EMPTY_LIST, home, gym), gym, home), true)
})
