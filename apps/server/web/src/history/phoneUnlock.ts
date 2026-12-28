/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { openUnlockRequest, type UnlockAnswer } from "../api/account.ts"
import { fromBase64, text, toBase64Url } from "./bytes.ts"
import { openSeed } from "./keys.ts"

/** A request to a phone and the one-time key its answer is sealed with. */
export type PhoneCode = { id: string; text: string; key: Uint8Array<ArrayBuffer> }

/** The link that opens Colota, from the QR code or a button: the request and the key to seal with. */
export const codeText = (id: string, key: Uint8Array) =>
  `colota://unlock?id=${encodeURIComponent(id)}&key=${toBase64Url(key)}`

/** Opens a request with a new one-time key, which only the link carries, so the server never sees it. */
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

const POLL_MS = 2000
/** The server's 120 s, so a session that ended meanwhile stops polling too. */
const CODE_MS = 120_000

/**
 * Waits for the phone's sealed answer and ends with null once the code is gone. The server hands the answer out once,
 * so it is read one at a time and never while `hidden`, where Android cuts a browser's network; `poll` reads at once.
 */
export function waitForAnswer(
  read: () => Promise<UnlockAnswer>,
  hidden: () => boolean,
  onEnd: (sealed: string | null) => void
) {
  let waiting = true
  let reading = false
  const stop = () => {
    waiting = false
    clearInterval(timer)
    clearTimeout(expiry)
  }
  const end = (sealed: string | null) => {
    if (!waiting) return
    stop()
    onEnd(sealed)
  }
  const poll = async () => {
    if (!waiting || reading || hidden()) return
    reading = true
    const answer = await read().catch(() => null)
    reading = false
    if (answer?.kind === "gone") end(null)
    else if (answer?.kind === "sealed") end(answer.sealed)
  }
  const timer = setInterval(poll, POLL_MS)
  const expiry = setTimeout(() => end(null), CODE_MS)
  return { poll, stop }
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
