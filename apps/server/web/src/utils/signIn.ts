/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { logIn, type LoginResult } from "../api.ts"

type Derive = (email: string, password: string) => Promise<string>

/** Sends the key derived from the password; the password itself never leaves the page. */
export async function withLoginKey<T>(
  email: string,
  password: string,
  deriveLoginKey: Derive,
  send: (key: string) => Promise<T>
): Promise<T | { kind: "failed" }> {
  let key: string
  try {
    key = await deriveLoginKey(email, password)
  } catch {
    return { kind: "failed" }
  }
  return send(key)
}

export function signIn(email: string, password: string, deriveLoginKey: Derive): Promise<LoginResult> {
  return withLoginKey(email, password, deriveLoginKey, (key) => logIn(email, key))
}
