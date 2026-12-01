/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { argon2, randomBytes, timingSafeEqual } from "node:crypto"
import { promisify } from "node:util"

const MEMORY = 19456
const PASSES = 2
const PARALLELISM = 1

function derive(password: string, nonce: Buffer, memory: number, passes: number, parallelism: number): Promise<Buffer> {
  // ü can be typed as one character or two.
  const message = password.normalize()
  return promisify(argon2)("argon2id", { message, nonce, memory, passes, parallelism, tagLength: 32 })
}

function encode(nonce: Buffer, key: Buffer): string {
  const [salt, hash] = [nonce, key].map((bytes) => bytes.toString("base64").replace(/=+$/, ""))
  return `$argon2id$v=19$m=${MEMORY},t=${PASSES},p=${PARALLELISM}$${salt}$${hash}`
}

// Unknown emails take as long to check, so timing doesn't show who has an account.
const NO_ACCOUNT = encode(randomBytes(16), randomBytes(32))

export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(16)
  return encode(nonce, await derive(password, nonce, MEMORY, PASSES, PARALLELISM))
}

export async function verifyPassword(password: string, encoded = NO_ACCOUNT): Promise<boolean> {
  const [, , , settings, salt, hash] = encoded.split("$")
  const [memory, passes, parallelism] = settings.split(",").map((setting) => Number(setting.slice(2)))
  const key = await derive(password, Buffer.from(salt, "base64"), memory, passes, parallelism)
  return timingSafeEqual(key, Buffer.from(hash, "base64"))
}
