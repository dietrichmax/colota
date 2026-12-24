/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { logIn, type LoginResult } from "../api.ts"
import { unlockWith } from "../history/unlock.ts"
import type { PasswordKeys } from "../password/derive.ts"

type Derive<K> = (email: string, password: string) => Promise<K>

/** Sends what is derived from the password; the password itself never leaves the page. */
export async function withLoginKey<K, T>(
  email: string,
  password: string,
  derive: Derive<K>,
  send: (derived: K) => Promise<T>
): Promise<T | { kind: "failed" }> {
  let derived: K
  try {
    derived = await derive(email, password)
  } catch {
    return { kind: "failed" }
  }
  return send(derived)
}

type SignInResult = { kind: "ok"; recoveryKey: Uint8Array | null } | Exclude<LoginResult, { kind: "ok" }>

/**
 * Signs in and opens the history with the same derived keys. A history that doesn't open leaves `recoveryKey` null and
 * the user signed in, since the unlock page tells the reason.
 */
export function signIn(email: string, password: string, derive: Derive<PasswordKeys>): Promise<SignInResult> {
  return withLoginKey(email, password, derive, async (keys): Promise<SignInResult> => {
    const result = await logIn(email, keys.loginKey)
    if (result.kind !== "ok") return result
    const opened = await unlockWith(keys).catch(() => null)
    return { kind: "ok", recoveryKey: opened?.kind === "ok" ? opened.recoveryKey : null }
  })
}
