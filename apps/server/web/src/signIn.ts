/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { logIn, type LoginResult } from "./api.ts"

/** Signs in with the key derived from the password; the password itself never leaves the page. */
export async function signIn(
  email: string,
  password: string,
  deriveLoginKey: (email: string, password: string) => Promise<string>
): Promise<LoginResult> {
  let key: string
  try {
    key = await deriveLoginKey(email, password)
  } catch {
    return { kind: "failed" }
  }
  return logIn(email, key)
}
