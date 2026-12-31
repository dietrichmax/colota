import assert from "node:assert/strict"
import { test } from "node:test"
import type { UploadResult } from "../web/src/api/immich.ts"
import { RequestError } from "../web/src/api/request.ts"
import { type Uploaded, uploadPhotos, type UploadProblem } from "../web/src/photos/uploadPhotos.ts"
import { ListTooLong } from "../web/src/utils/sealedList.ts"

const DECEMBER = Date.UTC(2026, 11, 4) / 1000
const JUNE = Date.UTC(2019, 5, 14) / 1000

type File = { name: string; takenAt: number }
const files = (...names: string[]): File[] => names.map((name) => ({ name, takenAt: DECEMBER }))

/** Uploads files with an answer for some of them; every other one is new in Immich. */
async function run(
  photos: File[],
  answers: Record<string, UploadResult["kind"]> = {},
  steps: Partial<Parameters<typeof uploadPhotos<File>>[1]> = {}
) {
  const log = { sent: [] as string[], stored: [] as Uploaded[][], left: {} as Record<string, UploadProblem["kind"]> }
  const stopping = new AbortController()
  const done = await uploadPhotos(
    photos,
    {
      upload: async ({ name }) => {
        log.sent.push(name)
        const kind = answers[name] ?? "ok"
        return (kind === "ok" ? { kind, id: name } : { kind, retryAfterSeconds: 60 }) as UploadResult
      },
      read: async (id) => ({ photo: { id, takenAt: DECEMBER, camera: true }, ready: false, shows: true }),
      store: async (photos) => void log.stored.push(photos),
      ...steps
    },
    {
      onStart: ({ name }) => name === "stop" && stopping.abort(),
      onStored: () => {},
      onProblem: ({ name }, { kind }) => (log.left[name] = kind)
    },
    stopping.signal
  )
  return { done, ...log }
}

test("a photo that fails stays with its reason, and the others go on", async () => {
  const { done, sent, stored, left } = await run(files("a", "b", "c", "d"), { b: "tooLarge", c: "failed" })
  assert.deepEqual(sent, ["a", "b", "c", "d"])
  assert.deepEqual(left, { b: "tooLarge", c: "failed" })
  assert.deepEqual(
    stored.flat().map(({ photo }) => photo),
    ["a", "d"]
  )
  assert.equal(done, 2)
})

test("nothing more is sent once every other photo would fail too", async () => {
  for (const kind of ["limited", "refused", "changed"] as const) {
    const { done, sent, left } = await run(files("a", "b", "c"), { b: kind })
    assert.deepEqual([done, sent, left], [1, ["a", "b"], { b: kind }])
  }
})

test("Cancel keeps the photos that are in Immich already at the place", async () => {
  const { done, stored, left } = await run(files("a", "stop", "c"), { stop: "failed" })
  assert.equal(done, 1)
  assert.deepEqual(
    stored.flat().map(({ photo }) => photo),
    ["a"]
  )
  // The one that was stopped didn't fail.
  assert.deepEqual(left, {})
})

test("many photos are stored a few at a time, so closing the tab loses few of them", async () => {
  const { stored } = await run(files(...Array.from({ length: 45 }, (_, i) => `${i}`)))
  assert.deepEqual(
    stored.map((photos) => photos.length),
    [20, 20, 5]
  )
})

test("the month of a photo comes from Immich, or from its file while Immich doesn't answer", async () => {
  const photo = { name: "a", takenAt: JUNE }
  assert.equal((await run([photo])).stored[0][0].month, "2026-12")
  const failing = await run([photo], {}, { read: () => Promise.reject(new Error("no answer")) })
  assert.equal(failing.stored[0][0].month, "2019-06")
})

test("a photo in Immich's trash is not counted as added", async () => {
  const { done, stored, left } = await run(
    files("a"),
    {},
    { read: async (id) => ({ photo: { id, takenAt: DECEMBER, camera: true }, ready: true, shows: false }) }
  )
  assert.deepEqual([done, stored, left], [0, [], { a: "hidden" }])
})

test("photos that couldn't be added to the place can be tried again, and a full list or a limit ends the upload", async () => {
  const names = Array.from({ length: 21 }, (_, i) => `${i}`)
  const failing = await run(files(...names), {}, { store: () => Promise.reject(new Error("offline")) })
  assert.equal(failing.done, 0)
  assert.deepEqual([failing.sent.length, failing.left["0"], failing.left["20"]], [21, "notStored", "notStored"])
  // Every other photo would be sent whole and then not stored either.
  const limited = new RequestError("GET /api/photo-choices", { status: 429, retryAfterSeconds: 60 })
  const slowed = await run(files(...names), {}, { store: () => Promise.reject(limited) })
  assert.deepEqual([slowed.sent.length, slowed.left["0"]], [20, "limited"])
  const full = await run(files(...names), {}, { store: () => Promise.reject(new ListTooLong()) })
  assert.deepEqual([full.sent.length, full.left["0"], full.left["20"]], [20, "listFull", undefined])
})
