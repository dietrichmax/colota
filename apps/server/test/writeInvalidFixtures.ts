/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/**
 * Writes fixtures/server/v2-invalid.json: the first block of v2.json, broken in one place per case. Run with
 * `npm run fixtures`.
 */

import { createCipheriv } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { deflateRawSync } from "node:zlib"
import { format, resolveConfig } from "prettier"
import { frame, unframe } from "../src/history/bytes.ts"

const FOLDER = new URL("../../../fixtures/server/", import.meta.url)
const OUT = new URL("v2-invalid.json", FOLDER)

const base64 = (text: string) => Buffer.from(text, "base64")
const fixture = JSON.parse(readFileSync(new URL("v2.json", FOLDER), "utf8"))
const key = base64(fixture.seed.block)
const [valid] = fixture.blocks
const bytes = base64(valid.bytes)
const plaintext = base64(valid.plaintext)
const encoded = base64(valid.encoded)
const [header, iv, sealed] = unframe(bytes, 3)!

function seal(plain: Buffer, { label = "colota/block/v2", nonce = iv } = {}) {
  const cipher = createCipheriv("aes-256-gcm", key, nonce).setAAD(frame([Buffer.from(label), header]))
  return frame([header, nonce, Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()])])
}

/** `change` on a copy. */
function changed(from: Buffer, change: (copy: Buffer) => void) {
  const copy = Buffer.from(from)
  change(copy)
  return copy
}

function padded(compressed: Buffer, length = compressed.length) {
  let size = 128
  while (size < compressed.length + 4) size *= 2
  const plain = Buffer.alloc(size)
  plain.writeUInt32BE(length)
  compressed.copy(plain, 4)
  return plain
}

const compressed = plaintext.subarray(4, 4 + plaintext.readUInt32BE(0))
const points = (...encoded: (Buffer | number[])[]) =>
  seal(padded(deflateRawSync(Buffer.concat(encoded.map((part) => Buffer.from(part))))))

// One point in zone "A" and no note, up to its twelve columns, which `zeros` fills.
const POINT_IN_A = [1, 1, 1, 0x41, 0]
const zeros = (count: number) => Array<number>(count).fill(0)
const BIG = [0xff, 0xff, 0xff, 0xff, 0x07]
// 8 MiB of text in the note its point names, so nothing but the size is wrong.
const NOTE_BYTES = 8 * 1024 * 1024
const HUGE_NOTE = [Buffer.from([1, 1, 1, 0x41, 1, 0x80, 0x80, 0x80, 0x04]), Buffer.alloc(NOTE_BYTES)]

const cases = {
  open: {
    "changed tag": changed(bytes, (copy) => (copy[copy.length - 1] ^= 1)),
    "changed ciphertext": changed(bytes, (copy) => (copy[copy.length - 100] ^= 1)),
    "changed header": frame([
      Buffer.from(header.toString().replace(/"day":\d+/, `"day":${fixture.day - 1}`)),
      iv,
      sealed
    ]),
    "label of a live block": seal(plaintext, { label: "colota/live/v1" }),
    "IV of 16 bytes": seal(plaintext, { nonce: Buffer.concat([iv, Buffer.alloc(4)]) }),
    "fourth frame part": Buffer.concat([bytes, frame([Buffer.alloc(0)])]),
    "two frame parts": frame([header, iv]),
    "frame part one byte past the end": changed(bytes, (copy) =>
      copy.writeUInt32BE(sealed.length + 1, bytes.length - sealed.length - 4)
    ),
    "frame cut off in a length": Buffer.concat([bytes, Buffer.alloc(3)])
  },
  unpack: {
    "plaintext not a power of two": seal(Buffer.concat([plaintext, Buffer.alloc(64)])),
    "plaintext under 128 bytes": seal(padded(deflateRawSync(Buffer.alloc(3))).subarray(0, 64)),
    "padding not zero": seal(changed(plaintext, (copy) => (copy[copy.length - 1] = 1))),
    "compressed length past the end": seal(padded(compressed, plaintext.length - 3)),
    "byte after the deflate stream": seal(padded(compressed, compressed.length + 1)),
    "deflate stream cut off": seal(padded(compressed.subarray(0, -10))),
    "not a deflate stream": seal(padded(Buffer.alloc(20, 0xff))),
    "more than 8 MiB of points": points(...HUGE_NOTE, zeros(10), [2, 0])
  },
  points: {
    "number of six bytes": points(POINT_IN_A, [0x80, 0x80, 0x80, 0x80, 0x80, 0], zeros(11)),
    "number past 32 bits": points(POINT_IN_A, zeros(1), [0xff, 0xff, 0xff, 0xff, 0x10], zeros(10)),
    "more points than bytes": points(BIG, zeros(2)),
    "more zones than bytes": points([1], BIG, [0x41]),
    "zone name past the end": points([1, 1], BIG, [0x41]),
    "zone that isn't UTF-8": points([1, 1, 1, 0xc3, 0], zeros(12)),
    "points cut off": points(encoded.subarray(0, -1)),
    "time past the day": points(POINT_IN_A, [0x80, 0xc6, 0x0a], zeros(11)),
    "time before the day": points(POINT_IN_A, [1], zeros(11)),
    "zone past the list": points(POINT_IN_A, zeros(9), [2, 0, 0]),
    "point without a zone list": points([1, 0, 0], zeros(12)),
    "note past the list": points(POINT_IN_A, zeros(10), [2, 0]),
    "more trip edits than bytes": points(encoded, [5, 1, 60, 1]),
    "trip edit past the last point": points(encoded, [1, 2, 60, 1]),
    "two trip edits on one point": points(encoded, [2, 1, 60, 1, 0, 60, 1]),
    "trip edit over no time": points(encoded, [1, 1, 0, 1]),
    "trip edit over 2^31 seconds": points(encoded, [1, 1, 0x80, 0x80, 0x80, 0x80, 0x08, 1]),
    "trip edit with an unknown action": points(encoded, [1, 1, 60, 2]),
    "bytes after the trip edits": points(encoded, [1, 1, 60, 1, 0])
  }
}

const list = Object.entries(cases).flatMap(([fails, broken]) =>
  Object.entries(broken).map(([reason, block]) => ({ reason, fails, bytes: block.toString("base64") }))
)
const options = { ...(await resolveConfig(OUT)), parser: "json" }
writeFileSync(OUT, await format(JSON.stringify({ cases: list }), options))
