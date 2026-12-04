/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createHash, createPublicKey, verify } from "node:crypto"
import type { Pool } from "pg"
import { inHousehold } from "./db/database.ts"
import type { Device } from "./devices.ts"
import { failure } from "./errors.ts"

/** Each part with its length in front, so the parts can be told apart again. */
export function frame(parts: Buffer[]): Buffer {
  return Buffer.concat(
    parts.flatMap((part) => {
      const size = Buffer.alloc(4)
      size.writeUInt32BE(part.length)
      return [size, part]
    })
  )
}

function unframe(bytes: Buffer, expected: number): Buffer[] | undefined {
  const parts: Buffer[] = []
  for (let at = 0; at < bytes.length;) {
    if (at + 4 > bytes.length) return undefined
    const size = bytes.readUInt32BE(at)
    if (at + 4 + size > bytes.length) return undefined
    parts.push(bytes.subarray(at + 4, at + 4 + size))
    at += 4 + size
  }
  return parts.length === expected ? parts : undefined
}

/** The signed parts, or undefined unless `publicKey` signed them under `label`. */
export function verifySigned(publicKey: Buffer, label: string, bytes: Buffer, expected: number): Buffer[] | undefined {
  const [body, signature] = unframe(bytes, 2) ?? []
  if (!body) return undefined
  const key = createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: publicKey.toString("base64url") },
    format: "jwk"
  })
  return verify(null, frame([Buffer.from(label), body]), key, signature) ? unframe(body, expected) : undefined
}

/** A phone's public keys, signed by the account's root key or, for a handover, by the previous phone. */
export type Card = {
  v: 1
  account: string
  device: string
  generation: number
  root: string
  recovery: string
  kem: string
  sign: string
  signer: string
}

const CARD_ORDER = ["v", "account", "device", "generation", "root", "recovery", "kem", "sign", "signer"] as const
/**
 * The parsed object, or undefined unless `json` is its one exact form: these fields in this order, no spaces, plain
 * numbers. Readers keep signed bytes forever, so no two parsers may read them differently.
 */
export function readExact<T>(json: Buffer, order: readonly string[]): T | undefined {
  let value: Record<string, unknown>
  try {
    value = JSON.parse(json.toString())
  } catch {
    return undefined
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const exact = Buffer.from(JSON.stringify(Object.fromEntries(order.map((field) => [field, value[field]]))))
  return json.equals(exact) ? (value as T) : undefined
}

/** X-Wing public keys, which read the day keys. */
const READER_KEY_BYTES = 1216

/** How a key copy names the key that opens it, so the copy needn't carry the 1216-byte key. */
export const readerId = (key: string) =>
  createHash("sha256")
    .update(frame([Buffer.from("colota/reader/v1"), Buffer.from(key, "base64")]))
    .digest()

export const isKey = (value: unknown, length: number) =>
  typeof value === "string" &&
  Buffer.from(value, "base64").length === length &&
  Buffer.from(value, "base64").toString("base64") === value

/** Undefined unless the card is in its exact form and the root key signed it. */
export function readCard(bytes: Buffer): Card | undefined {
  const [body] = unframe(bytes, 2) ?? []
  const [json] = (body && unframe(body, 1)) ?? []
  const card = json && readExact<Card>(json, CARD_ORDER)
  if (!card) return undefined
  const valid =
    card.v === 1 &&
    isKey(card.account, 16) &&
    isKey(card.device, 16) &&
    Number.isInteger(card.generation) &&
    card.generation >= 1 &&
    card.generation <= 2 ** 31 - 1 &&
    isKey(card.root, 32) &&
    isKey(card.sign, 32) &&
    isKey(card.recovery, READER_KEY_BYTES) &&
    isKey(card.kem, READER_KEY_BYTES) &&
    // With two equal keys, the phone could never hand over two distinct key copies.
    new Set([card.root, card.recovery, card.kem, card.sign]).size === 4 &&
    card.signer === "root"
  if (!valid) return undefined
  return verifySigned(Buffer.from(card.root, "base64"), "colota/phone/v1", bytes, 1) ? card : undefined
}

/** The first phone of an account brings its keys. Changing them later is a phone switch, not this. */
export function registerAccount(
  pool: Pool,
  device: Device,
  bytes: Buffer,
  card: Card
): Promise<"registered" | "already registered"> {
  const identity = Buffer.from(card.device, "base64")
  return inHousehold(pool, device.householdId, async (client) => {
    try {
      // Waits for a registration of this user that is still running, so a resend sees what it stored.
      const created = await client.query(
        `insert into account_keys (user_id, household_id, account_id, generation) values ($1, $2, $3, 1)
         on conflict do nothing`,
        [device.userId, device.householdId, Buffer.from(card.account, "base64")]
      )
      if (!created.rowCount) {
        const same = await client.query(
          `select 1 from cards join devices on devices.identity = cards.device_identity
           where cards.user_id = $1 and cards.card = $2 and devices.id = $3`,
          [device.userId, bytes, device.id]
        )
        if (same.rowCount) return "already registered"
        throw failure(409, "This account already has keys, or another one uses this ID")
      }
      await client.query(
        "insert into cards (user_id, household_id, generation, device_identity, card) values ($1, $2, 1, $3, $4)",
        [device.userId, device.householdId, identity, bytes]
      )
      const updated = await client.query("update devices set identity = $2 where id = $1", [device.id, identity])
      if (!updated.rowCount) throw failure(401, "Unknown device")
    } catch (error) {
      // The phone chose an account or device ID that is already in use.
      if ((error as { code?: string }).code === "23505") throw failure(409, "These keys are already in use")
      throw error
    }
    return "registered"
  })
}

/** The keys of a card that was checked when it was stored. */
export function storedCard(bytes: Buffer): Card {
  const [body] = unframe(bytes, 2)!
  return JSON.parse(unframe(body, 1)![0].toString())
}
