import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { fromBase64, jsonOf, toBase64, unframe } from "../web/src/history/bytes.ts"
import { blockKeyOf } from "../web/src/history/keys.ts"
import { decodePoints, openBlock } from "../web/src/history/points.ts"
import { encodePoints, pack, sealBlock } from "../web/src/history/seal.ts"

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
