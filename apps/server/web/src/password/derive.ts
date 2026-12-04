/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { argon2id } from "@noble/hashes/argon2.js"
import { hkdf } from "@noble/hashes/hkdf.js"
import { sha256 } from "@noble/hashes/sha2.js"

const text = new TextEncoder()

/** The key sent in place of the password, as FORMATS.md describes it. Takes a few seconds by design. */
export function deriveLoginKey(email: string, password: string): string {
  const salt = sha256(text.encode(`colota/password/v1:${email.toLowerCase()}`))
  const master = argon2id(text.encode(password.normalize("NFC")), salt, { m: 65536, t: 3, p: 4, dkLen: 32 })
  return btoa(String.fromCharCode(...hkdf(sha256, master, undefined, text.encode("colota/login/v1"), 32)))
}
