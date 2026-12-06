/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { expand, extract } from "@noble/hashes/hkdf.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { ml_kem768_x25519 as xwing } from "@noble/post-quantum/hybrid.js"
import { type Bytes, concat, frame, jsonOf, partsOf, text } from "./bytes.ts"

export type DayKeys = Map<string, CryptoKey>

const aesKey = (raw: Bytes) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"])

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i])

/**
 * The X-Wing private key of the account's recovery seed, or null when the unlock key doesn't open the wrapped key or
 * the seed isn't the card's: a wrong password, or a wrapped key from an older password or email.
 */
export async function openWrappedKey(
  unlockKey: Bytes,
  wrappedKey: Bytes,
  account: Bytes,
  cardRecovery: Uint8Array
): Promise<Uint8Array | null> {
  let seed: Uint8Array
  try {
    const additionalData = frame([text.encode("colota/wrapped-key/v1"), account])
    const iv = wrappedKey.subarray(0, 12)
    const opened = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData },
      await aesKey(unlockKey),
      wrappedKey.subarray(12)
    )
    seed = new Uint8Array(opened)
  } catch {
    return null
  }
  return recoveryKeyOf(seed, cardRecovery)
}

/** The X-Wing private key of a recovery seed, or null when the seed isn't the one on the card. */
export function recoveryKeyOf(seed: Uint8Array, cardRecovery: Uint8Array): Uint8Array | null {
  const { publicKey, secretKey } = xwing.keygen(seed)
  return sameBytes(publicKey, cardRecovery) ? secretKey : null
}

const SUITE = concat(text.encode("HPKE"), Uint8Array.of(0x64, 0x7a, 0x00, 0x01, 0x00, 0x02))
const labeled = (label: string, value: Uint8Array) => concat(text.encode("HPKE-v1"), SUITE, text.encode(label), value)
const NONE = new Uint8Array()

/** Opens RFC 9180 base mode with X-Wing, HKDF-SHA256 and AES-256-GCM and no additional data, as FORMATS.md uses it. */
export async function openHpke(
  secretKey: Uint8Array,
  encapsulated: Uint8Array,
  info: Uint8Array,
  sealed: Bytes
): Promise<Bytes> {
  const shared = xwing.decapsulate(encapsulated, secretKey)
  const context = concat(
    Uint8Array.of(0),
    extract(sha256, labeled("psk_id_hash", NONE), NONE),
    extract(sha256, labeled("info_hash", info), NONE)
  )
  const secret = extract(sha256, labeled("secret", NONE), shared)
  const derive = (label: string, length: number) =>
    concat(expand(sha256, secret, concat(Uint8Array.of(0, length), labeled(label, context)), length))
  const opened = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: derive("base_nonce", 12) },
    await aesKey(derive("key", 32)),
    sealed
  )
  return new Uint8Array(opened)
}

/** Opens a key copy, whose info binds it to its header. */
export async function openKeyCopy(secretKey: Uint8Array, copy: Bytes): Promise<{ id: string; key: CryptoKey }> {
  const [header, encapsulated, sealed] = partsOf(copy)
  const dayKey = await openHpke(
    secretKey,
    encapsulated,
    concat(text.encode("colota/key-copy/v1"), sha256(header)),
    sealed
  )
  return { id: jsonOf<{ key: string }>(header).key, key: await aesKey(dayKey) }
}
