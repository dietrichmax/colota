/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type Account, fetchWrappedKey, readAccount, type WrappedKeyResult } from "../api.ts"
import type { PasswordKeys } from "../password/derive.ts"
import { fromBase64 } from "./bytes.ts"
import { openSeed } from "./keys.ts"

export type UnlockResult =
  { kind: "ok"; recoveryKey: Uint8Array } | Exclude<WrappedKeyResult, { kind: "ok" }> | { kind: "stale" }

/** The account's `keyCheck`, which an opened seed must match. */
export const keyCheckOf = (account: Account) => fromBase64(account.keyCheck)

/** The account's seed, opened with the password. It stays in this tab's memory only. */
export async function unlock(
  email: string,
  password: string,
  derive: (email: string, password: string) => Promise<PasswordKeys>
): Promise<UnlockResult> {
  try {
    const keys = await derive(email, password)
    const wrapped = await fetchWrappedKey(keys.loginKey)
    if (wrapped.kind !== "ok") return wrapped
    const account = await readAccount()
    if (!account) return { kind: "none" }
    const recoveryKey = await openSeed(
      fromBase64(keys.unlockKey),
      fromBase64(wrapped.wrappedKey),
      "colota/wrapped-key/v2",
      fromBase64(wrapped.account),
      keyCheckOf(account)
    )
    return recoveryKey ? { kind: "ok", recoveryKey } : { kind: "stale" }
  } catch {
    return { kind: "failed" }
  }
}
