import assert from "node:assert/strict"
import { createDecipheriv } from "node:crypto"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { frame, unframe } from "../src/history/bytes.ts"
import { type Bytes, fromBase64 } from "../web/src/history/bytes.ts"
import { blockKeyOf } from "../web/src/history/keys.ts"
import { decodePoints, openBlock, unpack } from "../web/src/history/points.ts"

const read = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../../fixtures/server/${name}`, import.meta.url), "utf8"))
const { seed } = read("v2.json")
const cases: { reason: string; fails: "open" | "unpack" | "points"; bytes: string }[] = read("v2-invalid.json").cases

/** The block's plaintext by FORMATS.md with Node's own crypto, or null when it doesn't open. */
function plaintextOf(block: Buffer): Bytes | null {
  const [header, iv, sealed] = unframe(block, 3) ?? []
  if (iv?.length !== 12) return null
  try {
    const decipher = createDecipheriv("aes-256-gcm", Buffer.from(seed.block, "base64"), iv)
      .setAAD(frame([Buffer.from("colota/block/v2"), header]))
      .setAuthTag(sealed.subarray(-16))
    return Uint8Array.from(Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]))
  } catch {
    return null
  }
}

test("the browser refuses every block the app refuses", async () => {
  const key = await blockKeyOf(fromBase64(seed.seed))
  for (const { reason, bytes } of cases) await assert.rejects(openBlock(key, fromBase64(bytes)), Error, reason)
})

test("each broken block fails at the step it is broken for and passes the ones before", async () => {
  for (const { reason, fails, bytes } of cases) {
    const plaintext = plaintextOf(Buffer.from(bytes, "base64"))
    assert.equal(plaintext === null, fails === "open", reason)
    if (!plaintext) continue
    const encoded = await unpack(plaintext).catch(() => null)
    assert.equal(encoded === null, fails === "unpack", reason)
    if (encoded) assert.throws(() => decodePoints(encoded), Error, reason)
  }
})

test("a plaintext past 1 MiB is refused, though its size is a power of two", async () => {
  // An empty stored deflate block, so only the size is wrong.
  const plaintext = (size: number) => {
    const bytes = new Uint8Array(size)
    bytes.set([0, 0, 0, 5, 1, 0, 0, 0xff, 0xff])
    return bytes
  }
  assert.equal((await unpack(plaintext(1024 * 1024))).length, 0)
  await assert.rejects(unpack(plaintext(2 * 1024 * 1024)), /Not a padded size/)
})
