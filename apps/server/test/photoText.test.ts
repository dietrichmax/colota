import assert from "node:assert/strict"
import { test } from "node:test"
import type { ImmichAccount } from "../web/src/api/immich.ts"
import {
  keyState,
  mayDoEverything,
  mayUpload,
  missingText,
  NEEDED_TEXT
} from "../web/src/components/features/photos/keyText.ts"
import { takenText, timeText } from "../web/src/components/features/photos/photoText.ts"

const keyWith = (...permissions: string[]): ImmichAccount => ({ email: "anna@example.com", permissions })
const photo = { id: "a", takenAt: Date.UTC(2026, 11, 11, 22, 44) / 1000, camera: true }

test("a photo shows the time on the camera's clock, whatever time zone the browser is in", () => {
  const { TZ } = process.env
  for (const zone of ["Pacific/Auckland", "America/Los_Angeles"]) {
    process.env.TZ = zone
    assert.match(takenText(photo), /\b11\b/)
    assert.match(timeText(photo), /^(22|10):44/)
  }
  if (TZ === undefined) delete process.env.TZ
  else process.env.TZ = TZ
})

test("the permissions a key is missing are named, and a key with all rights is missing none", () => {
  assert.equal(missingText(keyWith("asset.read")), "asset.view and user.read")
  assert.equal(missingText(keyWith()), NEEDED_TEXT)
  assert.equal(missingText(keyWith("asset.read", "asset.view", "user.read")), "")
  assert.equal(missingText(keyWith("all")), "")
  assert.deepEqual(
    [["asset.upload"], ["all"], ["asset.read", "asset.view", "user.read"]].map((may) => mayUpload(keyWith(...may))),
    [true, true, false]
  )
  assert.deepEqual([mayDoEverything(keyWith("all")), mayDoEverything(keyWith("asset.read"))], [true, false])
})

test("only a key that works with every permission shows no warning", () => {
  const good = { kind: "ok", account: keyWith("asset.read", "asset.view", "user.read") } as const
  assert.deepEqual(keyState(good), { text: "can view photos", warning: false })
  const uploads = keyState({ kind: "ok", account: keyWith("asset.read", "asset.view", "user.read", "asset.upload") })
  assert.deepEqual(uploads, { text: "can view and upload photos", warning: false })
  const short = keyState({ kind: "ok", account: keyWith("asset.read", "asset.view") })
  assert.deepEqual(short, { text: "missing user.read", warning: true })
  assert.equal(keyState({ kind: "refused" })!.warning, true)
  assert.equal(keyState({ kind: "failed" }), null)
})
