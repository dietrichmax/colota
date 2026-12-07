/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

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

export function unframe(bytes: Buffer, expected: number): Buffer[] | undefined {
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

/**
 * The parsed object, or undefined unless `json` is its one exact form: these fields in this order, no spaces, plain
 * numbers. Readers keep these bytes forever, so no two parsers may read them differently.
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

export const isKey = (value: unknown, length: number) =>
  typeof value === "string" &&
  Buffer.from(value, "base64").length === length &&
  Buffer.from(value, "base64").toString("base64") === value

/** What the first phone of an account sends: the account ID, its phone ID and the seed's key check. */
export type Registration = { account: string; device: string; keyCheck: string }

/** The first phone of an account registers it. Another phone comes in only through a switch. */
export function registerAccount(
  pool: Pool,
  device: Device,
  sent: Registration
): Promise<"registered" | "already registered"> {
  const [account, identity, keyCheck] = [sent.account, sent.device, sent.keyCheck].map((value) =>
    Buffer.from(value, "base64")
  )
  return inHousehold(pool, device.householdId, async (client) => {
    try {
      // Waits for a registration of this user that is still running, so a resend sees what it stored.
      const created = await client.query(
        `insert into account_keys (user_id, household_id, account_id, key_check, device_identity)
         values ($1, $2, $3, $4, $5) on conflict do nothing`,
        [device.userId, device.householdId, account, keyCheck, identity]
      )
      if (!created.rowCount) {
        const same = await client.query(
          `select 1 from account_keys a join devices d on d.id = $5 and d.identity = a.device_identity
           where a.user_id = $1 and a.account_id = $2 and a.key_check = $3 and a.device_identity = $4`,
          [device.userId, account, keyCheck, identity, device.id]
        )
        if (same.rowCount) return "already registered"
        throw failure(409, "This account already has keys, or another one uses this ID")
      }
      const updated = await client.query("update devices set identity = $2 where id = $1", [device.id, identity])
      if (!updated.rowCount) throw failure(401, "Unknown device")
    } catch (error) {
      // The phone chose an account or phone ID that is already in use.
      if ((error as { code?: string }).code === "23505") throw failure(409, "These IDs are already in use")
      throw error
    }
    return "registered"
  })
}
