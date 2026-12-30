import assert from "node:assert/strict"
import { test } from "node:test"
import { blockKeyOf } from "../web/src/history/keys.ts"
import { readPhotoAccess } from "../web/src/photos/photoAccess.ts"
import { PHOTO_CHOICES, withHidden } from "../web/src/photos/photoChoices.ts"
import { PHOTO_LIST, withKey } from "../web/src/photos/photoList.ts"
import { sealList } from "../web/src/utils/sealedList.ts"

const SEED = new Uint8Array(32).fill(7)
const blockKey = await blockKeyOf(SEED)
const PHOTO = "8a3f5c1e-2b47-4d90-a6c8-1f7e9b0d2c34"
const immich = { openAddress: "https://photos.example.org", connection: "an-id" }
const photos = await sealList(blockKey, PHOTO_LIST, withKey(PHOTO_LIST.empty, "abc"))
const choices = await sealList(blockKey, PHOTO_CHOICES, withHidden(PHOTO_CHOICES.empty, PHOTO))

const answers = {
  "/api/immich": () => Response.json({ immich }),
  "/api/photos": () => Response.json({ version: 1, photos }),
  "/api/photo-choices": () => Response.json({ version: 1, choices })
}

const answer = (changed: Partial<typeof answers>) => async (url: unknown) =>
  ({ ...answers, ...changed })[url as keyof typeof answers]()

test("no photo shows while the hidden ones can't be read, or a hidden photo would show", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", answer({}))
  const access = await readPhotoAccess(SEED)
  assert.deepEqual(access?.source, { ...immich, key: "abc" })
  assert.deepEqual(access?.choices.hidden, new Set([PHOTO]))

  fetch.mock.mockImplementation(answer({ "/api/photo-choices": () => new Response(null, { status: 500 }) }))
  await assert.rejects(readPhotoAccess(SEED))
  // A list sealed under another key or label.
  fetch.mock.mockImplementation(answer({ "/api/photo-choices": () => Response.json({ version: 1, choices: photos }) }))
  await assert.rejects(readPhotoAccess(SEED))
})
