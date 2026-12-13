/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/* eslint-disable no-bitwise -- the PNG checksums are bit arithmetic */

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const STORED_BLOCK = 65535

/** The stay's ring as the browser draws it, a 28 dp square: 12 dp to the middle of a 3 dp line, filled. */
export function ringImage(fill: string, line: string, scale: number): { uri: string; scale: number } {
  const size = Math.ceil(28 * scale)
  const [middle, width, centre] = [12 * scale, 3 * scale, size / 2]
  const [inner, outer] = [middle - width / 2, middle + width / 2]
  const [inside, edge] = [rgb(fill), rgb(line)]
  const stride = size * 4 + 1
  const rows = new Uint8Array(size * stride)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x + 0.5 - centre, y + 0.5 - centre)
      const filled = cover(inner - distance)
      const at = y * stride + 1 + x * 4
      for (let c = 0; c < 3; c++) rows[at + c] = Math.round(edge[c] + (inside[c] - edge[c]) * filled)
      rows[at + 3] = Math.round(255 * cover(outer - distance))
    }
  }
  const header = new Uint8Array(13)
  new DataView(header.buffer).setUint32(0, size)
  new DataView(header.buffer).setUint32(4, size)
  header.set([8, 6, 0, 0, 0], 8)
  const png = [SIGNATURE, ...chunk("IHDR", header), ...chunk("IDAT", stored(rows)), ...chunk("IEND", new Uint8Array())]
  let text = ""
  for (const part of png) for (const byte of part) text += String.fromCharCode(byte)
  return { uri: `data:image/png;base64,${btoa(text)}`, scale }
}

/** How much of a pixel lies inside an edge this far past its centre. */
const cover = (past: number) => Math.min(1, Math.max(0, past + 0.5))

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))

function chunk(type: string, data: Uint8Array): Uint8Array[] {
  const head = new Uint8Array(8)
  new DataView(head.buffer).setUint32(0, data.length)
  head.set(
    Array.from(type, (c) => c.charCodeAt(0)),
    4
  )
  const crc = new Uint8Array(4)
  new DataView(crc.buffer).setUint32(0, crc32([head.subarray(4), data]))
  return [head, data, crc]
}

/** zlib without compression: the image is a few kilobytes and decoded once per theme. */
function stored(data: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(data.length / STORED_BLOCK))
  const out = new Uint8Array(2 + blocks * 5 + data.length + 4)
  const view = new DataView(out.buffer)
  out.set([0x78, 0x01])
  let at = 2
  for (let block = 0; block < blocks; block++) {
    const part = data.subarray(block * STORED_BLOCK, (block + 1) * STORED_BLOCK)
    out[at] = block === blocks - 1 ? 1 : 0
    view.setUint16(at + 1, part.length, true)
    view.setUint16(at + 3, ~part.length & 0xffff, true)
    out.set(part, at + 5)
    at += 5 + part.length
  }
  let [a, b] = [1, 0]
  for (const byte of data) {
    a = (a + byte) % 65521
    b = (b + a) % 65521
  }
  view.setUint32(at, ((b << 16) | a) >>> 0)
  return out
}

let crcTable: Uint32Array | null = null

function crc32(parts: Uint8Array[]): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (const part of parts) for (const byte of part) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
