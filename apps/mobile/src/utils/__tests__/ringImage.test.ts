import { ringImage } from "../ringImage"

const zlib: { inflateSync: (data: Uint8Array) => Uint8Array; crc32: (data: Uint8Array) => number } = require("zlib")

/** Reads the PNG as a decoder does, refusing a chunk whose checksum is wrong. */
function decode(uri: string) {
  const bytes = Uint8Array.from(atob(uri.replace("data:image/png;base64,", "")), (c) => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const chunks: Record<string, Uint8Array> = {}
  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    const data = bytes.subarray(at + 8, at + 8 + length)
    expect(view.getUint32(at + 8 + length)).toBe(zlib.crc32(bytes.subarray(at + 4, at + 8 + length)))
    chunks[type] = data
    at += 12 + length
  }
  const header = new DataView(chunks.IHDR.buffer, chunks.IHDR.byteOffset)
  const size = header.getUint32(0)
  expect(header.getUint32(4)).toBe(size)
  expect([...chunks.IHDR.subarray(8)]).toEqual([8, 6, 0, 0, 0])
  expect(chunks.IEND.length).toBe(0)
  const rows = zlib.inflateSync(chunks.IDAT)
  expect(rows.length).toBe(size * (size * 4 + 1))
  const pixel = (x: number, y: number) => [...rows.subarray(y * (size * 4 + 1) + 1 + x * 4).subarray(0, 4)]
  return { size, pixel }
}

describe("ringImage", () => {
  it("draws the browser's ring, a 28 dp square filled to 12 dp under a 3 dp line, in the device's pixels", () => {
    const { uri, scale } = ringImage("#FFFFFF", "#0B7D73", 3)
    const { size, pixel } = decode(uri)

    expect([size, scale]).toEqual([84, 3])
    expect(pixel(42, 42)).toEqual([255, 255, 255, 255])
    expect(pixel(42, 42 - 30)).toEqual([255, 255, 255, 255])
    expect(pixel(42, 42 - 36)).toEqual([0x0b, 0x7d, 0x73, 255])
    expect(pixel(42, 0)[3]).toBe(0)
    expect(pixel(0, 0)[3]).toBe(0)
  })

  it("rounds the square up on a density between steps, so the line is never cut at the edge", () => {
    const { size, pixel } = decode(ringImage("#2D2D2D", "#2DD4BF", 2.625).uri)

    expect(size).toBe(74)
    expect(pixel(37, 37)).toEqual([0x2d, 0x2d, 0x2d, 255])
    expect(pixel(37, 3)).toEqual([0x2d, 0xd4, 0xbf, 255])
    expect(pixel(37, 70)).toEqual([0x2d, 0xd4, 0xbf, 255])
    expect([pixel(37, 0)[3], pixel(37, 73)[3]]).toEqual([0, 0])
  })

  it("splits the pixels into stored blocks of at most 65535 bytes, the most one may hold", () => {
    const { size, pixel } = decode(ringImage("#FFFFFF", "#000000", 6).uri)

    expect(size).toBe(168)
    expect(pixel(84, 84)).toEqual([255, 255, 255, 255])
  })
})
