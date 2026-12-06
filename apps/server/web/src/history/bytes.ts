/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export const text = new TextEncoder()

/** Bytes WebCrypto takes: not a view of a SharedArrayBuffer. */
export type Bytes = Uint8Array<ArrayBuffer>

export const fromBase64 = (value: string): Bytes => Uint8Array.from(atob(value), (char) => char.charCodeAt(0))

export const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))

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

export function unframe(bytes: Bytes): Bytes[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const parts: Bytes[] = []
  for (let at = 0; at < bytes.length; at += 4 + view.getUint32(at)) {
    parts.push(bytes.subarray(at + 4, at + 4 + view.getUint32(at)))
  }
  return parts
}

/** The parts of a signed object's body. The server and the phone check the signatures; this page comes from the server. */
export const partsOf = (signed: Bytes) => unframe(unframe(signed)[0])

export const jsonOf = <T>(bytes: Uint8Array): T => JSON.parse(new TextDecoder().decode(bytes))
