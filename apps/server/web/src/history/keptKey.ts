/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type Bytes, concat, text } from "./bytes.ts"

const LABEL = text.encode("colota/kept-key/v1")

/**
 * Seals the recovery key under a new AES key that can't be exported, so the sealed bytes may go to the server and only
 * this browser opens them again.
 */
export async function sealKey(recoveryKey: Uint8Array): Promise<{ key: CryptoKey; sealed: Bytes }> {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: LABEL }, key, concat(recoveryKey))
  return { key, sealed: concat(iv, new Uint8Array(sealed)) }
}

/** The recovery key, or null when `sealed` wasn't sealed under `key`. */
export async function openSealedKey(key: CryptoKey, sealed: Bytes): Promise<Uint8Array | null> {
  try {
    const opened = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: sealed.subarray(0, 12), additionalData: LABEL },
      key,
      sealed.subarray(12)
    )
    return new Uint8Array(opened)
  } catch {
    return null
  }
}
