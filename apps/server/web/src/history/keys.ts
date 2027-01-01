/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { hkdf } from "@noble/hashes/hkdf.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { type Bytes, concat, frame, text } from "./bytes.ts"

/** The label FORMATS.md binds a wrapped seed to, beside the account ID. */
export const WRAPPED_KEY_LABEL = "colota/wrapped-key/v2"

const derived = (seed: Uint8Array, info: string) => concat(hkdf(sha256, seed, undefined, text.encode(info), 32))

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i])

/** The key every block is encrypted under, as FORMATS.md derives it from the seed. */
export async function blockKeyOf(seed: Uint8Array): Promise<CryptoKey> {
  // Closing the history fills the seed with zeros, and anyone could open what a key made from zeros seals.
  if (!seed.some(Boolean)) throw new Error("The history is closed")
  const raw = derived(seed, "colota/block/v2")
  try {
    return await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt", "encrypt"])
  } finally {
    raw.fill(0)
  }
}

/**
 * The seed from 60 sealed bytes (IV, ciphertext and tag under `key`, bound to `label` and `context`), or null when it
 * doesn't open or isn't the account's: a wrong password, a wrapped seed from an older password or email, or an answer
 * meant for another request.
 */
export async function openSeed(
  key: Bytes,
  sealed: Bytes,
  label: string,
  context: Uint8Array,
  keyCheck: Uint8Array
): Promise<Uint8Array | null> {
  let seed: Uint8Array
  try {
    const opened = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: sealed.subarray(0, 12), additionalData: frame([text.encode(label), context]) },
      await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["decrypt"]),
      sealed.subarray(12)
    )
    seed = new Uint8Array(opened)
  } catch {
    return null
  }
  if (sameBytes(derived(seed, "colota/key-check/v2"), keyCheck)) return seed
  seed.fill(0)
  return null
}

/** The 60 bytes FORMATS.md stores as the wrapped seed: IV, the seed encrypted under `unlockKey` and the tag. */
export async function wrapSeed(
  unlockKey: Bytes,
  seed: Uint8Array,
  account: Uint8Array,
  iv: Bytes = crypto.getRandomValues(new Uint8Array(12))
): Promise<Bytes> {
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: frame([text.encode(WRAPPED_KEY_LABEL), account]) },
    await crypto.subtle.importKey("raw", unlockKey, "AES-GCM", false, ["encrypt"]),
    seed as Bytes
  )
  return concat(iv, new Uint8Array(sealed))
}
