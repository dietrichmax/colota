import assert from "node:assert/strict"
import { argon2Sync, createDecipheriv, createHash, hkdfSync } from "node:crypto"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { inflateRawSync } from "node:zlib"
import { frame, unframe } from "../src/history/bytes.ts"
import { blockKeyOf } from "../web/src/history/keys.ts"
import { decodePoints, openBlock } from "../web/src/history/points.ts"
import { start } from "./phone.ts"

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8"))
const WORD_LIST = new URL(
  "../../mobile/android/app/src/main/resources/com/Colota/colotaserver/keys/bip39-english.txt",
  import.meta.url
)
const base64 = (text: string) => Buffer.from(text, "base64")
const seed = base64(fixture.seed.seed)
const derived = (info: string) => Buffer.from(hkdfSync("sha256", seed, Buffer.alloc(0), info, 32)).toString("base64")

function open(key: Buffer, iv: Buffer, sealed: Buffer, additionalData: Buffer) {
  const decipher = createDecipheriv("aes-256-gcm", key, iv).setAAD(additionalData).setAuthTag(sealed.subarray(-16))
  return Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()])
}

test("the words, keys, headers and points of the test vectors match their bytes", async () => {
  const list = readFileSync(WORD_LIST, "utf8").trim().split("\n")
  const bits = fixture.seed.words
    .split(" ")
    .map((word: string) => list.indexOf(word).toString(2).padStart(11, "0"))
    .join("")
  const fromWords = Buffer.from(Array.from({ length: 33 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2)))
  assert.deepEqual(fromWords.subarray(0, 32), seed)
  assert.equal(fromWords[32], createHash("sha256").update(seed).digest()[0])
  assert.equal(derived("colota/block/v2"), fixture.seed.block)
  assert.equal(derived("colota/key-check/v2"), fixture.seed.keyCheck)

  const blockKey = await blockKeyOf(seed)
  for (const block of fixture.blocks) {
    const bytes = base64(block.bytes)
    assert.equal(createHash("sha256").update(bytes).digest("base64"), block.hash)
    const [header, iv, sealed] = unframe(bytes, 3)!
    assert.equal(header.toString(), JSON.stringify(block.header))
    const additionalData = frame([Buffer.from("colota/block/v2"), header])
    const plaintext = open(base64(fixture.seed.block), iv, sealed, additionalData)
    assert.equal(plaintext.toString("base64"), block.plaintext)
    assert.ok(plaintext.length >= 128 && (plaintext.length & (plaintext.length - 1)) === 0)
    const encoded = inflateRawSync(plaintext.subarray(4, 4 + plaintext.readUInt32BE(0)))
    assert.equal(encoded.toString("base64"), block.encoded)
    assert.deepEqual(decodePoints(new Uint8Array(encoded), block.header.kind === "summary"), {
      zones: block.zones,
      notes: block.notes,
      points: block.points,
      edits: block.edits
    })
    // The browser opens it with the key it derives itself.
    assert.equal((await openBlock(blockKey, new Uint8Array(bytes))).length, block.points.length)
  }
})

test("the password and email give the login and unlock keys of the test vectors", () => {
  const { email, password, loginKey, unlockKey } = fixture.password
  const argon = argon2Sync("argon2id", {
    message: Buffer.from(password.normalize("NFC")),
    nonce: createHash("sha256").update(`colota/password/v1:${email.toLowerCase()}`).digest(),
    memory: 65536,
    passes: 3,
    parallelism: 4,
    tagLength: 32
  })
  const key = (info: string) => Buffer.from(hkdfSync("sha256", argon, Buffer.alloc(0), info, 32)).toString("base64")
  assert.equal(key("colota/login/v1"), loginKey)
  assert.equal(key("colota/unlock/v1"), unlockKey)
})

test("the unlock key opens the wrapped seed of its own account only", () => {
  const wrapped = base64(fixture.password.wrappedKey)
  assert.equal(wrapped.length, 60)
  const unwrap = (account: Buffer) =>
    open(
      base64(fixture.password.unlockKey),
      wrapped.subarray(0, 12),
      wrapped.subarray(12),
      frame([Buffer.from("colota/wrapped-key/v2"), account])
    )
  assert.deepEqual(unwrap(base64(fixture.account)), seed)
  assert.throws(() => unwrap(Buffer.alloc(16)))
})

test("the QR code's key opens the phone's answer for its own request only", () => {
  const { id, key, code, sealed } = fixture.unlock
  const answer = base64(sealed)
  assert.equal(answer.length, 60)
  assert.equal(new URL(code).searchParams.get("key"), base64(key).toString("base64url"))
  const unseal = (request: string) =>
    open(
      base64(key),
      answer.subarray(0, 12),
      answer.subarray(12),
      frame([Buffer.from("colota/phone-unlock/v2"), Buffer.from(request)])
    )
  assert.deepEqual(unseal(id), seed)
  assert.throws(() => unseal("0f5c3d2e-8a71-4b6c-9e10-2d4f6a8b0c1e"))
})

test("the live link's key opens its block, whose header names the link", () => {
  const { id, key, link, header, bytes, plaintext, encoded, zones, notes, points } = fixture.live
  assert.equal(link, `#live=${base64(id).toString("base64url")}.${base64(key).toString("base64url")}`)
  const [headerBytes, iv, sealed] = unframe(base64(bytes), 3)!
  assert.equal(headerBytes.toString(), JSON.stringify(header))
  assert.equal(header.link, id)
  const opened = open(base64(key), iv, sealed, frame([Buffer.from("colota/live/v1"), headerBytes]))
  assert.equal(opened.toString("base64"), plaintext)
  const inflated = inflateRawSync(opened.subarray(4, 4 + opened.readUInt32BE(0)))
  assert.equal(inflated.toString("base64"), encoded)
  assert.deepEqual(decodePoints(new Uint8Array(inflated), false), { zones, notes, points, edits: [] })
  // Under the history's label it doesn't open, so a live block can't pass for a history block.
  assert.throws(() => open(base64(key), iv, sealed, frame([Buffer.from("colota/block/v2"), headerBytes])))
})

test("the block key opens the phone's status for its own device only, as JSON padded with spaces", () => {
  const { id, fields, plaintext } = fixture.status
  const bytes = base64(fixture.status.bytes)
  assert.equal(bytes.length, 540)
  const additionalData = (device: string) => frame([Buffer.from("colota/device-status/v1"), Buffer.from(device)])
  const key = base64(fixture.seed.block)
  const opened = open(key, bytes.subarray(0, 12), bytes.subarray(12), additionalData(id))
  assert.equal(opened.toString("base64"), plaintext)
  assert.match(opened.toString(), /^\{.*\} {2,}$/)
  assert.deepEqual(JSON.parse(opened.toString()), fields)
  // Moved to another device, it doesn't open.
  assert.throws(() =>
    open(key, bytes.subarray(0, 12), bytes.subarray(12), additionalData("0f5c3d2e-8a71-4b6c-9e10-2d4f6a8b0c1e"))
  )
})

test("the block key opens the account's places, as JSON padded with spaces to 1 KiB", () => {
  const { fields, plaintext } = fixture.places
  const bytes = base64(fixture.places.bytes)
  assert.equal(bytes.length, 12 + 1024 + 16)
  const opened = open(
    base64(fixture.seed.block),
    bytes.subarray(0, 12),
    bytes.subarray(12),
    frame([Buffer.from("colota/places/v1")])
  )
  assert.equal(opened.toString("base64"), plaintext)
  assert.match(opened.toString(), /^\{.*\} {2,}$/)
  assert.deepEqual(JSON.parse(opened.toString()), fields)
  // Under the status's label it doesn't open, so one sealed object can't pass for another.
  assert.throws(() =>
    open(
      base64(fixture.seed.block),
      bytes.subarray(0, 12),
      bytes.subarray(12),
      frame([Buffer.from("colota/device-status/v1")])
    )
  )
})

test("the block key opens the account's trip edits under their own label, as JSON padded with spaces to 1 KiB", () => {
  const { fields, plaintext } = fixture.tripEdits
  const bytes = base64(fixture.tripEdits.bytes)
  const openUnder = (label: string) =>
    open(base64(fixture.seed.block), bytes.subarray(0, 12), bytes.subarray(12), frame([Buffer.from(label)]))
  assert.equal(bytes.length, 12 + 1024 + 16)
  const opened = openUnder("colota/trip-edits/v1")
  assert.equal(opened.toString("base64"), plaintext)
  assert.deepEqual(JSON.parse(opened.toString()), fields)
  assert.throws(() => openUnder("colota/places/v1"))
})

test("the block key opens the account's photos list under its own label, as JSON padded with spaces to 1 KiB", () => {
  const { fields, plaintext } = fixture.photos
  const bytes = base64(fixture.photos.bytes)
  const openUnder = (label: string) =>
    open(base64(fixture.seed.block), bytes.subarray(0, 12), bytes.subarray(12), frame([Buffer.from(label)]))
  assert.equal(bytes.length, 12 + 1024 + 16)
  const opened = openUnder("colota/photos/v1")
  assert.equal(opened.toString("base64"), plaintext)
  assert.deepEqual(JSON.parse(opened.toString()), fields)
  assert.throws(() => openUnder("colota/places/v1"))
})

test("the block key opens the account's photo choices under their own label, as JSON padded with spaces to 1 KiB", () => {
  const { fields, plaintext } = fixture.photoChoices
  const bytes = base64(fixture.photoChoices.bytes)
  const openUnder = (label: string) =>
    open(base64(fixture.seed.block), bytes.subarray(0, 12), bytes.subarray(12), frame([Buffer.from(label)]))
  assert.equal(bytes.length, 12 + 1024 + 16)
  const opened = openUnder("colota/photo-choices/v1")
  assert.equal(opened.toString("base64"), plaintext)
  assert.deepEqual(JSON.parse(opened.toString()), fields)
  assert.throws(() => openUnder("colota/photos/v1"))
})

test("the block key opens each trash entry for its own ID only, as JSON padded with spaces to 1 KiB", () => {
  const [first, second] = fixture.trash
  const openAs = (bytes: Buffer, id: string) =>
    open(
      base64(fixture.seed.block),
      bytes.subarray(0, 12),
      bytes.subarray(12),
      frame([Buffer.from("colota/trash/v1"), Buffer.from(id)])
    )
  for (const { id, fields, plaintext, bytes } of [first, second]) {
    assert.equal(base64(bytes).length, 12 + 1024 + 16)
    const opened = openAs(base64(bytes), id)
    assert.equal(opened.toString("base64"), plaintext)
    assert.deepEqual(JSON.parse(opened.toString()), fields)
  }
  // The server can't swap two entries, or a restore would show the wrong points.
  assert.throws(() => openAs(base64(first.bytes), second.id))
})

test("the server takes the account, every block, the status, the lists and the trash of the test vectors", async (t) => {
  const { account, device, seed, day } = fixture
  const server = await start(t, undefined, { account, device, keyCheck: seed.keyCheck })

  for (const block of fixture.blocks) {
    assert.deepEqual((await server.send([base64(block.bytes)])).blocks, [{ hash: block.hash, result: "stored" }])
  }
  const read = await server.app.inject({
    url: `/v1/days?from=${day}&to=${day}&blocks=true`,
    headers: { authorization: `Bearer ${server.token}` }
  })
  // The day block replaced the sync block; the summary sits beside it.
  assert.deepEqual(
    read
      .json()
      .days[0].inventory.map((entry: { block: string }) => entry.block)
      .toSorted(),
    fixture.blocks
      .slice(1)
      .map((block: { bytes: string }) => block.bytes)
      .toSorted()
  )
  const status = await server.app.inject({
    method: "PUT",
    url: "/v1/device/status",
    headers: { authorization: `Bearer ${server.token}` },
    payload: { status: fixture.status.bytes }
  })
  assert.equal(status.statusCode, 204)
  const places = await server.app.inject({
    method: "PUT",
    url: "/v1/places",
    headers: { authorization: `Bearer ${server.token}` },
    payload: { version: 0, places: fixture.places.bytes }
  })
  assert.equal(places.statusCode, 200)
  const tripEdits = await server.app.inject({
    method: "PUT",
    url: "/v1/trip-edits",
    headers: { authorization: `Bearer ${server.token}` },
    payload: { version: 0, edits: fixture.tripEdits.bytes }
  })
  assert.equal(tripEdits.statusCode, 200)
  const photos = await server.app.inject({
    method: "PUT",
    url: "/api/photos",
    cookies: { "__Host-session": server.session },
    payload: { version: 0, photos: fixture.photos.bytes }
  })
  assert.equal(photos.statusCode, 200)
  const choices = await server.app.inject({
    method: "PUT",
    url: "/api/photo-choices",
    cookies: { "__Host-session": server.session },
    payload: { version: 0, choices: fixture.photoChoices.bytes }
  })
  assert.equal(choices.statusCode, 200)
  for (const { id, bytes } of fixture.trash) {
    const moved = await server.app.inject({
      method: "POST",
      url: "/api/trash",
      cookies: { "__Host-session": server.session },
      payload: { id, sealed: bytes }
    })
    assert.equal(moved.statusCode, 201)
  }
})
