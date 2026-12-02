/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createPublicKey, verify } from "node:crypto"
import type { Pool } from "pg"
import { inHousehold } from "./database.ts"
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
function verifySigned(publicKey: Buffer, label: string, bytes: Buffer, expected: number): Buffer[] | undefined {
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
const isKey = (value: unknown, length: number) =>
  typeof value === "string" &&
  Buffer.from(value, "base64").length === length &&
  Buffer.from(value, "base64").toString("base64") === value

/**
 * Undefined unless the root key signed it and its bytes are the one exact form: these fields in this order, no spaces,
 * plain numbers. Readers keep the bytes forever, so no two parsers may read them differently.
 */
export function readCard(bytes: Buffer): Card | undefined {
  const [body] = unframe(bytes, 2) ?? []
  const [json] = (body && unframe(body, 1)) ?? []
  if (!json) return undefined
  let card: Card
  try {
    card = JSON.parse(json.toString())
  } catch {
    return undefined
  }
  if (typeof card !== "object" || card === null) return undefined
  const exact = Buffer.from(JSON.stringify(Object.fromEntries(CARD_ORDER.map((field) => [field, card[field]]))))
  const valid =
    json.equals(exact) &&
    card.v === 1 &&
    isKey(card.account, 16) &&
    isKey(card.device, 16) &&
    card.generation === 1 &&
    ["root", "recovery", "kem", "sign"].every((field) => isKey(card[field as keyof Card], 32)) &&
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
