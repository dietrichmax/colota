import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { fromBase64 } from "../web/src/history/bytes.ts"
import { blockKeyOf } from "../web/src/history/keys.ts"
import { sealJson } from "../web/src/history/sealedJson.ts"
import {
  PHOTO_CHOICES,
  withAdded,
  withAddsLocation,
  withHidden,
  withoutAdded,
  withPhotosMerged,
  withPlacePhotos,
  withShown,
  withUploaded
} from "../web/src/photos/photoChoices.ts"
import { openList, sealList } from "../web/src/utils/sealedList.ts"

const blockKey = await blockKeyOf(new Uint8Array(32).fill(7))
const PHOTO = "8a3f5c1e-2b47-4d90-a6c8-1f7e9b0d2c34"
const OTHER = "0b9d1c2e-7f36-4a58-8e21-5c4d3b2a1f60"
const PLACE = "AAAAAAAAAAAAAAAAAAAAAg"

const opened = async (fields: object) =>
  openList(blockKey, PHOTO_CHOICES, await sealJson(blockKey, ["colota/photo-choices/v1"], fields, 1024))

test("the browser reads the photo choices of the test vectors", async () => {
  const { seed, photoChoices } = JSON.parse(
    readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8")
  )
  const list = await openList(await blockKeyOf(fromBase64(seed.seed)), PHOTO_CHOICES, photoChoices.bytes)
  const [{ hidden }, { photosOff }, { added, place, month }] = photoChoices.fields.choices
  assert.deepEqual([list?.hidden, list?.placesOff], [new Set([hidden]), new Set([photosOff])])
  assert.deepEqual(list?.added, [{ photo: added, place, month }])
  assert.equal(list?.addsLocation, false)
})

test("showing a photo or a place again undoes only that choice and keeps what a newer version wrote", async () => {
  const later = { choices: [{ note: "by a newer version", place: PLACE }], other: 1 }
  const before = (await opened(later))!
  const chosen = withPlacePhotos(withHidden(withHidden(before, PHOTO), OTHER), PLACE, false)

  const stored = await openList(blockKey, PHOTO_CHOICES, await sealList(blockKey, PHOTO_CHOICES, chosen))
  assert.deepEqual([...stored!.hidden], [PHOTO, OTHER])
  assert.deepEqual([...stored!.placesOff], [PLACE])

  const one = withShown(stored!, PHOTO)
  assert.deepEqual([[...one.hidden], [...one.placesOff]], [[OTHER], [PLACE]])
  assert.deepEqual(withPlacePhotos(withShown(one, OTHER), PLACE, true).fields, later)
})

test("a choice that is there already changes nothing, so no list is stored for it", () => {
  const hidden = withHidden(PHOTO_CHOICES.empty, PHOTO)
  assert.equal(withHidden(hidden, PHOTO), hidden)
  const off = withPlacePhotos(hidden, PLACE, false)
  assert.equal(withPlacePhotos(off, PLACE, false), off)
  assert.equal(withPlacePhotos(hidden, PLACE, true), hidden)
})

test("photos off at either of two merged places are off at the one that stays", () => {
  const otherPlace = "AAAAAAAAAAAAAAAAAAAABA"
  const off = withPlacePhotos(PHOTO_CHOICES.empty, PLACE, false)
  assert.ok(withPhotosMerged(off, otherPlace, PLACE).placesOff.has(otherPlace))
  assert.equal(withPhotosMerged(off, PLACE, otherPlace), off)
  assert.equal(withPhotosMerged(PHOTO_CHOICES.empty, PLACE, otherPlace), PHOTO_CHOICES.empty)
})

const OTHER_PLACE = "AAAAAAAAAAAAAAAAAAAABA"
const december = (...photos: string[]) => photos.map((photo) => ({ photo, month: "2026-12" }))

test("a photo is added to a place once, to several places, and removed from one of them only", () => {
  const added = withAdded(PHOTO_CHOICES.empty, PLACE, december(PHOTO, OTHER))
  assert.equal(withAdded(added, PLACE, december(PHOTO)), added)
  const both = withAdded(added, OTHER_PLACE, december(PHOTO))
  const left = withoutAdded(both, PLACE, [PHOTO])
  assert.deepEqual(
    left.added.map(({ photo, place }) => [photo, place]),
    [
      [OTHER, PLACE],
      [PHOTO, OTHER_PLACE]
    ]
  )
})

test("the photos added to a place that is merged into another are added to that one", () => {
  const list = withAdded(withAdded(PHOTO_CHOICES.empty, PLACE, december(PHOTO)), OTHER_PLACE, december(PHOTO, OTHER))
  const { added } = withPhotosMerged(list, PLACE, OTHER_PLACE)
  assert.deepEqual(
    added.filter(({ place }) => place === PLACE).map(({ photo }) => photo),
    [PHOTO, OTHER]
  )
})

test("an uploaded photo shows at its place, also when it was hidden or added under another month before", () => {
  const before = withHidden(withAdded(PHOTO_CHOICES.empty, PLACE, december(PHOTO)), PHOTO)
  const list = withUploaded(before, PLACE, [{ photo: PHOTO, month: "2019-06" }])
  assert.deepEqual(list.added, [{ photo: PHOTO, place: PLACE, month: "2019-06" }])
  assert.equal(list.hidden.size, 0)
})

test("a location is added to uploaded photos until the user turns that off, and the choices stay", async () => {
  const hidden = withHidden(PHOTO_CHOICES.empty, PHOTO)
  assert.equal(hidden.addsLocation, true)
  const off = await openList(
    blockKey,
    PHOTO_CHOICES,
    await sealList(blockKey, PHOTO_CHOICES, withAddsLocation(hidden, false))
  )
  assert.deepEqual([off!.addsLocation, off!.hidden.size], [false, 1])
  assert.equal(withAddsLocation(off!, false), off)
  assert.equal(withShown(off!, PHOTO).addsLocation, false)
  assert.deepEqual(withAddsLocation(off!, true).fields, hidden.fields)
})

test("an ID that isn't one is ignored, since a photo's goes into a request path", async () => {
  const list = await opened({ choices: [{ hidden: "../../users" }, { hidden: 1 }, { photosOff: "home" }, null, "x"] })
  assert.deepEqual([list?.hidden.size, list?.placesOff.size], [0, 0])
  const wrong = [
    { added: "../../users", place: PLACE, month: "2026-12" },
    { added: PHOTO, place: "home", month: "2026-12" },
    { added: PHOTO, place: PLACE, month: "2026-13" }
  ]
  assert.deepEqual((await opened({ choices: wrong }))?.added, [])
  assert.equal(await opened({ hidden: [] }), null)
})
