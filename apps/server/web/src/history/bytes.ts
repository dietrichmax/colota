/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export const text = new TextEncoder()

/** Bytes WebCrypto takes: not a view of a SharedArrayBuffer. */
export type Bytes = Uint8Array<ArrayBuffer>

export const fromBase64 = (value: string): Bytes => Uint8Array.from(atob(value), (char) => char.charCodeAt(0))

// Spreading a whole block into one call overflows the stack past about 100 KiB.
const BASE64_CHUNK = 0x8000

export function toBase64(bytes: Uint8Array): string {
  let binary = ""
  for (let at = 0; at < bytes.length; at += BASE64_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(at, at + BASE64_CHUNK))
  }
  return btoa(binary)
}

/** Base64url without padding, as links spell bytes. */
export const toBase64Url = (bytes: Uint8Array) =>
  toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

export const fromBase64Url = (value: string): Bytes =>
  fromBase64(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4))

export function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** FORMATS.md's frame: each part with its length in front, as 4 bytes big-endian. */
export function frame(parts: Uint8Array[]): Bytes {
  return concat(
    ...parts.flatMap((part) => {
      const length = new Uint8Array(4)
      new DataView(length.buffer).setUint32(0, part.length)
      return [length, part]
    })
  )
}

/** The parts of a frame. Throws unless `bytes` holds exactly `expected` complete ones. */
export function unframe(bytes: Bytes, expected: number): Bytes[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const parts: Bytes[] = []
  for (let at = 0; at < bytes.length;) {
    const end = at + 4 + view.getUint32(at)
    if (end > bytes.length) throw new Error("A part of the frame is cut off")
    parts.push(bytes.subarray(at + 4, end))
    at = end
  }
  if (parts.length !== expected) throw new Error("The frame has another number of parts")
  return parts
}

/**
 * Refuses bytes that aren't UTF-8 and a leading byte order mark, as the app does, so both read the same sealed text
 * or neither.
 */
export const jsonOf = <T>(bytes: Uint8Array): T =>
  JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes))
