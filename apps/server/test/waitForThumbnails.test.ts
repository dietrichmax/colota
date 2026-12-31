import assert from "node:assert/strict"
import { test } from "node:test"
import type { Uploaded } from "../web/src/photos/uploadPhotos.ts"
import { waitForThumbnails } from "../web/src/photos/waitForThumbnails.ts"

const DECEMBER = Date.UTC(2026, 11, 4) / 1000
const uploaded = (photo: string, ready = false, month = "2026-12"): Uploaded => ({ photo, month, ready })
const answer = (id: string, ready: boolean) => ({ photo: { id, takenAt: DECEMBER, camera: true }, ready })

test("a photo is asked for until its thumbnail is there, also after a failed request", async () => {
  const asked: string[] = []
  const { ready, moved } = await waitForThumbnails(
    [uploaded("there", true), uploaded("slow")],
    async (id) => {
      asked.push(id)
      if (asked.length === 1) throw new Error("no answer")
      return answer(id, true)
    },
    AbortSignal.timeout(10_000)
  )
  assert.deepEqual(asked, ["slow", "slow"])
  assert.deepEqual([ready.map(({ photo }) => photo), moved], [["there", "slow"], []])
})

test("a photo Immich dates to another month is moved there, or the place would look for it in the wrong one", async () => {
  const wrong = uploaded("a", false, "2019-06")
  const { ready, moved } = await waitForThumbnails([wrong], async (id) => answer(id, true), AbortSignal.timeout(10_000))
  assert.deepEqual(moved, [uploaded("a", true)])
  assert.deepEqual(ready, moved)
})

test("a photo that never gets a thumbnail ends the wait and keeps none of the others back", async () => {
  const { ready } = await waitForThumbnails(
    [uploaded("never"), uploaded("fast")],
    async (id) => answer(id, id === "fast"),
    AbortSignal.timeout(300)
  )
  assert.deepEqual(
    ready.map(({ photo }) => photo),
    ["fast"]
  )
})
