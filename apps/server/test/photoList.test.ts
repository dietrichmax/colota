import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { fromBase64 } from "../web/src/history/bytes.ts"
import { blockKeyOf } from "../web/src/history/keys.ts"
import { sealJson } from "../web/src/history/sealedJson.ts"
import { PHOTO_LIST, storeKey, withKey } from "../web/src/photos/photoList.ts"
import { openList, sealList } from "../web/src/utils/sealedList.ts"

const blockKey = await blockKeyOf(new Uint8Array(32).fill(7))
const KEY = "aB3+xyz/0123"

const reopened = async (fields: object) =>
  openList(blockKey, PHOTO_LIST, await sealJson(blockKey, ["colota/photos/v1"], fields, 1024))

test("the browser reads the photos list of the test vectors", async () => {
  const { seed, photos } = JSON.parse(
    readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8")
  )
  const list = await openList(await blockKeyOf(fromBase64(seed.seed)), PHOTO_LIST, photos.bytes)
  assert.equal(list?.key, photos.fields.key)
})

test("connecting stores the API key and disconnecting removes only that", async () => {
  const later = { photos: [{ id: "a newer version's entry" }], other: 1 }
  const connected = withKey((await reopened(later))!, KEY)
  assert.equal(connected.key, KEY)

  const stored = await openList(blockKey, PHOTO_LIST, await sealList(blockKey, PHOTO_LIST, connected))
  assert.deepEqual(stored, { fields: { ...later, key: KEY }, entries: later.photos, key: KEY })

  const disconnected = withKey(stored!, null)
  assert.deepEqual(disconnected, { fields: later, entries: later.photos, key: null })
})

test("no key is stored with a seed that locking filled with zeros", async (t) => {
  // With no list to open first, a first list would be sealed under a key anyone can derive.
  const sent = t.mock.method(globalThis, "fetch", async () => Response.json({ version: 0, photos: null }))
  await assert.rejects(storeKey(new Uint8Array(32), KEY), /locked/)
  assert.equal(sent.mock.callCount(), 0)
})

test("a key with characters a request header can't hold is ignored, and a list without photos doesn't open", async () => {
  assert.equal((await reopened({ key: "line\nbreak", photos: [] }))?.key, null)
  assert.equal((await reopened({ key: "", photos: [] }))?.key, null)
  assert.equal(await reopened({ key: KEY }), null)
})
