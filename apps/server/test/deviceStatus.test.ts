import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { concat, frame, fromBase64, text, toBase64 } from "../web/src/history/bytes.ts"
import { openStatus, openStatuses } from "../web/src/history/deviceStatus.ts"
import { blockKeyOf } from "../web/src/history/keys.ts"

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8"))
const seed = fromBase64(fixture.seed.seed)
const { id, fields, bytes } = fixture.status

/** A status as the phone seals it, from whatever JSON text a test gives. */
async function seal(json: string, device: string) {
  const plaintext = new Uint8Array(512).fill(0x20)
  plaintext.set(text.encode(json))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const additionalData = frame([text.encode("colota/device-status/v1"), text.encode(device)])
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData },
    await blockKeyOf(seed),
    plaintext
  )
  return toBase64(concat(iv, new Uint8Array(ciphertext)))
}

test("the browser reads the status of the test vectors under its own device's ID only", async () => {
  const key = await blockKeyOf(seed)
  assert.deepEqual(await openStatus(key, id, bytes), fields)
  assert.equal(await openStatus(key, "0f5c3d2e-8a71-4b6c-9e10-2d4f6a8b0c1e", bytes), null)
})

test("a newer phone's fields are skipped and one of another type is unknown, so the browser still shows the rest", async () => {
  const json = JSON.stringify({ sealed: 1796025900, tracking: "yes", unsent: 3, charging: true })
  const status = await openStatus(await blockKeyOf(seed), "pixel", await seal(json, "pixel"))
  assert.deepEqual(status, {
    sealed: 1796025900,
    model: null,
    android: null,
    app: null,
    tracking: null,
    locationOn: null,
    locationAlways: null,
    locationPrecise: null,
    batteryOptimized: null,
    unsent: 3,
    unsentSince: null
  })
})

test("a status moved to another phone, not a JSON object or garbled is unreadable on its own, and a phone that sent none is left out", async () => {
  const statuses = await openStatuses(seed, [
    { id, status: bytes },
    { id: "moved", status: bytes },
    { id: "list", status: await seal("[1]", "list") },
    { id: "cut", status: await seal('{"sealed":', "cut") },
    { id: "garbled", status: "not base64!" },
    { id: "quiet", status: null }
  ])
  assert.deepEqual(
    [...statuses],
    [
      [id, fields],
      ["moved", "unreadable"],
      ["list", "unreadable"],
      ["cut", "unreadable"],
      ["garbled", "unreadable"]
    ]
  )
})

test("a time the browser can't show is unknown, so a phone that writes milliseconds doesn't break the page", async () => {
  const now = Date.UTC(2026, 11, 12, 12)
  const key = await blockKeyOf(seed)
  const read = async (fields: object) => openStatus(key, "pixel", await seal(JSON.stringify(fields), "pixel"), now)
  const times = async (sealed: unknown, unsentSince: unknown) => {
    const status = await read({ sealed, unsentSince, unsent: -1 })
    return [status?.sealed, status?.unsentSince, status?.unsent]
  }
  assert.deepEqual(await times(now / 1000, now / 1000 - 60), [now / 1000, now / 1000 - 60, null])
  assert.deepEqual(await times(now, now * 1000), [null, null, null])
  assert.deepEqual(await times(946_684_799, now / 1000 + 86_401), [null, null, null])
  assert.deepEqual(await times(now / 1000 + 0.5, "1796025900"), [null, null, null])
})
