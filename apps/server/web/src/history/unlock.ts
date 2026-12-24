/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type Account, fetchWrappedKey, readAccount, SignedOut, type WrappedKeyResult } from "../api.ts"
import type { PasswordKeys } from "../password/derive.ts"
import { passwordMessage } from "../utils/passwordMessage.ts"
import { fromBase64 } from "./bytes.ts"
import { openSeed, WRAPPED_KEY_LABEL } from "./keys.ts"

type UnlockResult =
  | { kind: "ok"; recoveryKey: Uint8Array; account: string }
  | Exclude<WrappedKeyResult, { kind: "ok" }>
  | { kind: "stale" }

export const NOT_SET_UP =
  "Your phone hasn't set up password unlock yet. Open Colota on your phone. It asks for your password once."

/** What a failed unlock tells the user; `failed` names what didn't work. */
export function unlockMessage(result: Exclude<UnlockResult, { kind: "ok" }>, failed = "Unlocking"): string {
  switch (result.kind) {
    case "none":
      return NOT_SET_UP
    case "stale":
      return "This password doesn't open your history. Open Colota on your phone to set up password unlock again."
    default:
      return passwordMessage(result, failed)
  }
}

/** The account's `keyCheck`, which an opened seed must match. */
export const keyCheckOf = (account: Account) => fromBase64(account.keyCheck)

/**
 * The account's seed, opened with the password. It stays in this tab's memory only. Throws `SignedOut` when the session
 * ended.
 */
export async function unlock(
  email: string,
  password: string,
  derive: (email: string, password: string) => Promise<PasswordKeys>
): Promise<UnlockResult> {
  let keys: PasswordKeys
  try {
    keys = await derive(email, password)
  } catch {
    return { kind: "failed" }
  }
  return unlockWith(keys)
}

/**
 * The seed, opened with keys derived from the password; `account` is the account ID it belongs to. Throws `SignedOut`
 * when the session ended.
 */
export async function unlockWith(keys: PasswordKeys): Promise<UnlockResult> {
  try {
    const wrapped = await fetchWrappedKey(keys.loginKey)
    if (wrapped.kind !== "ok") return wrapped
    const account = await readAccount()
    if (!account) return { kind: "none" }
    const recoveryKey = await openSeed(
      fromBase64(keys.unlockKey),
      fromBase64(wrapped.wrappedKey),
      WRAPPED_KEY_LABEL,
      fromBase64(wrapped.account),
      keyCheckOf(account)
    )
    return recoveryKey ? { kind: "ok", recoveryKey, account: wrapped.account } : { kind: "stale" }
  } catch (error) {
    if (error instanceof SignedOut) throw error
    return { kind: "failed" }
  }
}
