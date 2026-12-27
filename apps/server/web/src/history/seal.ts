/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type Bytes, concat, frame, text } from "./bytes.ts"
import {
  BLOCK_LABEL,
  COLUMNS,
  type Decoded,
  type EncodedEdit,
  MAX_ENCODED,
  MAX_PLAINTEXT,
  MIN_PLAINTEXT,
  SUMMARY_COLUMNS
} from "./points.ts"

type BlockHeader = {
  account: string
  device: string
  series: string
  day: number
  first: number
  last: number
  kind: "sync" | "day" | "summary"
  replaces: string[]
  sealed: number
}

/** FORMATS.md's point encoding, which `decodePoints` reads back. */
export function encodePoints(
  { zones, notes, points, edits }: { zones: string[]; notes: string[]; points: Decoded[]; edits: EncodedEdit[] },
  summary = false
): Bytes {
  const bytes: number[] = []
  const varint = (value: number) => {
    for (; value >= 128; value = Math.floor(value / 128)) bytes.push((value % 128) + 128)
    bytes.push(value)
  }
  const names = (list: string[]) => {
    varint(list.length)
    for (const name of list) {
      const utf8 = text.encode(name)
      varint(utf8.length)
      for (const byte of utf8) bytes.push(byte)
    }
  }
  varint(points.length)
  names(zones)
  names(notes)
  for (const column of summary ? SUMMARY_COLUMNS : COLUMNS) {
    let previous = 0
    for (const point of points) {
      const value = point[column]!
      const step = (value - previous) | 0
      varint(((step << 1) ^ (step >> 31)) >>> 0)
      previous = value
    }
  }
  if (edits.length) {
    varint(edits.length)
    let previous = 0
    for (const { index, gap, action } of edits) {
      varint(index - previous)
      varint(gap)
      varint(action)
      previous = index
    }
  }
  return Uint8Array.from(bytes)
}

async function deflate(bytes: Bytes): Promise<Bytes> {
  const compressed = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))
  return new Uint8Array(await new Response(compressed).arrayBuffer())
}

/** The plaintext of a block: the compressed length, the compressed points and zeros up to a power of two. */
export async function pack(encoded: Bytes): Promise<Bytes> {
  const compressed = await deflate(encoded)
  let size = MIN_PLAINTEXT
  while (size < compressed.length + 4) size *= 2
  if (size > MAX_PLAINTEXT || encoded.length > MAX_ENCODED) throw new Error("The points don't fit one block")
  const plaintext = new Uint8Array(size)
  new DataView(plaintext.buffer).setUint32(0, compressed.length)
  plaintext.set(compressed, 4)
  return plaintext
}

/**
 * A block as the server stores it, its header in the exact order FORMATS.md gives. The IV is random unless a test
 * passes one, since one key seals every block.
 */
export async function sealBlock(
  blockKey: CryptoKey,
  header: BlockHeader,
  plaintext: Bytes,
  iv: Bytes = crypto.getRandomValues(new Uint8Array(12))
): Promise<Bytes> {
  const { account, device, series, day, first, last, kind, replaces, sealed } = header
  const json = text.encode(JSON.stringify({ v: 2, account, device, series, day, first, last, kind, replaces, sealed }))
  const additionalData = frame([BLOCK_LABEL, json])
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, blockKey, plaintext)
  return frame([json, iv, concat(new Uint8Array(ciphertext))])
}
