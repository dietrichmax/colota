/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { sha256 } from "@noble/hashes/sha2.js"
import { ml_kem768_x25519 as xwing } from "@noble/post-quantum/hybrid.js"
import { openUnlockRequest } from "../api.ts"
import { concat, fromBase64, text, toBase64, unframe } from "./bytes.ts"
import { openHpke, recoveryKeyOf } from "./keys.ts"

/** A QR code for the phone and the one-time key its answer is sealed for. */
export type PhoneCode = { id: string; text: string; secretKey: Uint8Array }

const base64url = (bytes: Uint8Array) => toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

/** The link the QR code holds, opened by the phone's camera: the request and the SHA-256 of the key to seal for. */
export const codeText = (id: string, publicKey: Uint8Array) =>
  `colota://unlock?id=${encodeURIComponent(id)}&key=${base64url(sha256(publicKey))}`

/** Opens a request with a new one-time key; the phone seals for this key only, whatever key the server hands it. */
export async function newPhoneCode(): Promise<PhoneCode> {
  const { publicKey, secretKey } = xwing.keygen()
  try {
    const { id } = await openUnlockRequest(toBase64(publicKey))
    return { id, secretKey, text: codeText(id, publicKey) }
  } catch (error) {
    secretKey.fill(0)
    throw error
  }
}

/** The account's recovery key from the phone's answer, or null when it doesn't open or isn't the card's seed. */
export async function openPhoneAnswer(
  code: PhoneCode,
  sealed: string,
  cardRecovery: Uint8Array
): Promise<Uint8Array | null> {
  try {
    const [encapsulated, ciphertext] = unframe(fromBase64(sealed))
    const info = concat(text.encode("colota/phone-unlock/v1"), text.encode(code.id))
    const seed = await openHpke(code.secretKey, encapsulated, info, ciphertext)
    try {
      return recoveryKeyOf(seed, cardRecovery)
    } finally {
      seed.fill(0)
    }
  } catch {
    return null
  }
}
