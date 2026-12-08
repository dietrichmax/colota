/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { openUnlockRequest } from "../api.ts"
import { fromBase64, text, toBase64 } from "./bytes.ts"
import { openSeed } from "./keys.ts"

/** A QR code for the phone and the one-time key its answer is sealed with. */
export type PhoneCode = { id: string; text: string; key: Uint8Array<ArrayBuffer> }

const base64url = (bytes: Uint8Array) => toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

/** The link the QR code holds, opened by the phone's camera: the request and the key to seal with. */
export const codeText = (id: string, key: Uint8Array) =>
  `colota://unlock?id=${encodeURIComponent(id)}&key=${base64url(key)}`

/** Opens a request with a new one-time key, which only the QR code carries, so the server never sees it. */
export async function newPhoneCode(): Promise<PhoneCode> {
  const key = crypto.getRandomValues(new Uint8Array(32))
  try {
    const { id } = await openUnlockRequest()
    return { id, key, text: codeText(id, key) }
  } catch (error) {
    key.fill(0)
    throw error
  }
}

/** The account's seed from the phone's answer, or null when it doesn't open or isn't the account's. */
export async function openPhoneAnswer(
  code: PhoneCode,
  sealed: string,
  keyCheck: Uint8Array
): Promise<Uint8Array | null> {
  try {
    return await openSeed(code.key, fromBase64(sealed), "colota/phone-unlock/v2", text.encode(code.id), keyCheck)
  } catch {
    return null
  }
}
