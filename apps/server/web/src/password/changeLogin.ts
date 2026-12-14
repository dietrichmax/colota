/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { changeLogin, type LoginChangeResult, SignedOut } from "../api.ts"
import { fromBase64, toBase64 } from "../history/bytes.ts"
import { wrapSeed } from "../history/keys.ts"
import { unlockWith } from "../history/unlock.ts"
import type { PasswordKeys } from "./derive.ts"

type Login = { email: string; password: string }

export type ChangeResult = LoginChangeResult | { kind: "stale" }

/**
 * Changes the email or the password, which both make the keys: opens the wrapped seed with the old ones and wraps it for
 * the new ones, so the history stays readable. Without a wrapped seed it sends none, and the phone wraps it again.
 * Throws `SignedOut` when the session ended.
 */
export async function changeLoginKeys(
  from: Login,
  to: Login,
  derive: (email: string, password: string) => Promise<PasswordKeys>
): Promise<ChangeResult> {
  let seed: Uint8Array | null = null
  try {
    const old = await derive(from.email, from.password)
    const opened = await unlockWith(old)
    if (opened.kind === "ok") seed = opened.recoveryKey
    else if (opened.kind !== "none") return opened
    const next = await derive(to.email, to.password)
    const wrappedKey =
      opened.kind === "ok"
        ? toBase64(await wrapSeed(fromBase64(next.unlockKey), opened.recoveryKey, fromBase64(opened.account)))
        : null
    return await changeLogin({ password: old.loginKey, email: to.email, newPassword: next.loginKey, wrappedKey })
  } catch (error) {
    if (error instanceof SignedOut) throw error
    return { kind: "failed" }
  } finally {
    seed?.fill(0)
  }
}
