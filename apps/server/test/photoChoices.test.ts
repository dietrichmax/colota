import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { fromBase64 } from "../web/src/history/bytes.ts"
import { blockKeyOf } from "../web/src/history/keys.ts"
import { sealJson } from "../web/src/history/sealedJson.ts"
import {
  PHOTO_CHOICES,
  withHidden,
  withPhotosMerged,
  withPlacePhotos,
  withShown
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
  const [{ hidden }, { photosOff }] = photoChoices.fields.choices
  assert.deepEqual([list?.hidden, list?.placesOff], [new Set([hidden]), new Set([photosOff])])
})

test("showing a photo or a place again undoes only that choice and keeps what a newer version wrote", async () => {
  const later = { choices: [{ photo: PHOTO, place: PLACE, added: "by a newer version" }], other: 1 }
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

test("an ID that isn't one is ignored, since a photo's goes into a request path", async () => {
  const list = await opened({ choices: [{ hidden: "../../users" }, { hidden: 1 }, { photosOff: "home" }, null, "x"] })
  assert.deepEqual([list?.hidden.size, list?.placesOff.size], [0, 0])
  assert.equal(await opened({ hidden: [] }), null)
})
