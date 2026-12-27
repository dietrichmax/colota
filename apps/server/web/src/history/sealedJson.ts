/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { concat, frame, fromBase64, jsonOf, text, toBase64 } from "./bytes.ts"

const MIN_PLAINTEXT = 1024

const additionalData = (context: string[]) => frame(context.map((part) => text.encode(part)))

/** The JSON sealed as `base64` for `context`, or null when it doesn't open under this key. */
export async function openJson(blockKey: CryptoKey, context: string[], base64: string): Promise<unknown> {
  try {
    const sealed = fromBase64(base64)
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: sealed.subarray(0, 12), additionalData: additionalData(context) },
      blockKey,
      sealed.subarray(12)
    )
    return jsonOf(new Uint8Array(plaintext))
  } catch {
    return null
  }
}

/**
 * `fields` as FORMATS.md seals them: JSON padded with spaces to a power of two from 1 KiB, under the block key and bound
 * to `context`. Null when that takes more than `maxPlaintext` bytes.
 */
export async function sealJson(
  blockKey: CryptoKey,
  context: string[],
  fields: object,
  maxPlaintext: number
): Promise<string | null> {
  const json = text.encode(JSON.stringify(fields))
  let size = MIN_PLAINTEXT
  while (size < json.length) size *= 2
  if (size > maxPlaintext) return null
  const plaintext = new Uint8Array(size).fill(0x20)
  plaintext.set(json)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: additionalData(context) },
    blockKey,
    plaintext
  )
  return toBase64(concat(iv, new Uint8Array(sealed)))
}
