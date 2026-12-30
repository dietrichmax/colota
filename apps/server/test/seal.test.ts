import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { fromBase64, jsonOf, toBase64, unframe } from "../web/src/history/bytes.ts"
import { blockKeyOf, wrapSeed } from "../web/src/history/keys.ts"
import { decodePoints, openBlock } from "../web/src/history/points.ts"
import { encodePoints, pack, sealBlock } from "../web/src/history/seal.ts"
import { sealJson } from "../web/src/history/sealedJson.ts"

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8"))
const blockKey = () => blockKeyOf(fromBase64(fixture.seed.seed))

test("the browser encodes the points of fixtures/server byte for byte as the app does", () => {
  for (const block of fixture.blocks) {
    const summary = block.header.kind === "summary"
    const encoded = fromBase64(block.encoded)

    assert.equal(toBase64(encodePoints(decodePoints(encoded, summary), summary)), block.encoded)
  }
})

test("a block the browser seals is the app's byte for byte, so the phone and every reader open it", async () => {
  for (const block of fixture.blocks) {
    const [header, iv] = unframe(fromBase64(block.bytes), 3)
    const sealed = await sealBlock(await blockKey(), jsonOf(header), fromBase64(block.plaintext), iv)

    assert.equal(toBase64(sealed), block.bytes)
  }
})

test("packed points open again, whatever deflate the browser has", async () => {
  const block = fixture.blocks.find((found: { header: { kind: string } }) => found.header.kind === "day")
  const plaintext = await pack(fromBase64(block.encoded))
  const sealed = await sealBlock(await blockKey(), block.header, plaintext)

  const points = await openBlock(await blockKey(), sealed)
  assert.deepEqual(
    points.map((point) => point.upload),
    [1, 2, 3]
  )
  assert.equal(Math.log2(plaintext.length) % 1, 0, "padded to a power of two")
})

test("points that don't fit one block are refused rather than sealed past the server's limit", async () => {
  const noise = new Uint8Array(randomBytes(1024 * 1024))

  await assert.rejects(pack(noise), /don't fit/)
  // These deflate to a few KiB, but every reader stops inflating at 8 MiB.
  await assert.rejects(pack(new Uint8Array(8 * 1024 * 1024 + 1)), /don't fit/)
})

test("a block of the largest padded size goes to base64 and back, as a dense day's block is sent", () => {
  const block = new Uint8Array(randomBytes(1024 * 1024))

  assert.deepEqual(fromBase64(toBase64(block)), block)
})

test("sealed text that isn't UTF-8 is refused, as the app refuses it, so both read the same list or neither", () => {
  assert.deepEqual(jsonOf(new TextEncoder().encode('{"name":"Café"}')), { name: "Café" })
  // In Latin-1 the é is one byte, which no UTF-8 text holds.
  assert.throws(() => jsonOf(Uint8Array.from(Buffer.from('{"name":"Café"}', "latin1"))), TypeError)
  assert.throws(() => jsonOf(new TextEncoder().encode("\uFEFF{}")), SyntaxError, "a byte order mark is no JSON")
})

test("every seal draws its own IV, since a key that used one twice would show what the two texts share", async () => {
  const key = await blockKey()
  const [header] = unframe(fromBase64(fixture.blocks[0].bytes), 3)
  const plaintext = fromBase64(fixture.blocks[0].plaintext)
  const [unlockKey, seed, account] = [32, 32, 16].map((length) => new Uint8Array(randomBytes(length)))
  const ivs: Uint8Array[] = []
  for (let seal = 0; seal < 2; seal++) {
    ivs.push(unframe(await sealBlock(key, jsonOf(header), plaintext), 3)[1])
    ivs.push(fromBase64((await sealJson(key, ["colota/test"], {}, 1024))!).subarray(0, 12))
    ivs.push((await wrapSeed(unlockKey, seed, account)).subarray(0, 12))
  }

  assert.equal(new Set(ivs.map((iv) => toBase64(iv))).size, 6)
})
