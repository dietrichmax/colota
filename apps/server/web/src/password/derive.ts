/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { argon2id } from "@noble/hashes/argon2.js"
import { hkdf } from "@noble/hashes/hkdf.js"
import { sha256 } from "@noble/hashes/sha2.js"

const text = new TextEncoder()

export type PasswordKeys = { loginKey: string; unlockKey: string }

/**
 * The key sent in place of the password and the key that opens the wrapped recovery key, from one Argon2id run, as
 * FORMATS.md describes them. Takes a few seconds by design.
 */
export function derivePasswordKeys(email: string, password: string): PasswordKeys {
  const salt = sha256(text.encode(`colota/password/v1:${email.toLowerCase()}`))
  const master = argon2id(text.encode(password.normalize("NFC")), salt, { m: 65536, t: 3, p: 4, dkLen: 32 })
  const key = (info: string) => btoa(String.fromCharCode(...hkdf(sha256, master, undefined, text.encode(info), 32)))
  return { loginKey: key("colota/login/v1"), unlockKey: key("colota/unlock/v1") }
}
