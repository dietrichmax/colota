/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type Account, fetchWrappedKey, readAccount, type WrappedKeyResult } from "../api/account.ts"
import type { PasswordKeys } from "../password/derive.ts"
import { passwordMessage } from "../utils/refusedMessage.ts"
import { fromBase64 } from "./bytes.ts"
import { openSeed, WRAPPED_KEY_LABEL } from "./keys.ts"

type UnlockResult =
  | { kind: "ok"; recoveryKey: Uint8Array; account: string }
  | Exclude<WrappedKeyResult, { kind: "ok" }>
  | { kind: "stale" }

export const NOT_SET_UP =
  "Your password can't open your history yet. Open Colota on your phone. It asks for your password once."

/** In place of a setting that needs the open history. */
export const NEEDS_HISTORY = "Available once Colota on your phone is paired and has your password."

/** What a failed unlock tells the user. */
export function unlockMessage(result: Exclude<UnlockResult, { kind: "ok" }>): string {
  switch (result.kind) {
    case "none":
      return NOT_SET_UP
    case "stale":
      return "This password doesn't open your history. Open Colota on your phone to set up Password unlock again."
    default:
      return passwordMessage(result, "Signing in")
  }
}

/** The account's `keyCheck`, which an opened seed must match. */
export const keyCheckOf = (account: Account) => fromBase64(account.keyCheck)

/** The account's seed, opened with the password. It stays in this tab's memory only. */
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

/** The seed, opened with keys derived from the password; `account` is the account ID it belongs to. */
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
  } catch {
    return { kind: "failed" }
  }
}
