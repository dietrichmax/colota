/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool } from "pg"
import type { User } from "./accounts.ts"
import { lockRecording } from "../history/blocks.ts"
import { inHousehold } from "../db/database.ts"
import type { Device } from "../devices/devices.ts"
import { failure } from "../errors.ts"

/** The email that salts the login key, and the hash it is checked against. */
export function loginOf(pool: Pool, device: Device): Promise<{ email: string; passwordHash: string }> {
  return inHousehold(pool, device.householdId, async (client) => {
    const { rows } = await client.query<{ email: string; passwordHash: string }>(
      `select email, password_hash as "passwordHash" from users where id = $1`,
      [device.userId]
    )
    if (!rows[0]) throw failure(401, "Unknown device")
    return rows[0]
  })
}

/** Stores the key only while `passwordHash` is still the user's, so a password changed meanwhile can't get a stale one. */
export function storeWrappedKey(
  pool: Pool,
  device: Device,
  wrappedKey: Buffer,
  passwordHash: string
): Promise<"stored" | "not recording" | "password changed"> {
  return inHousehold(pool, device.householdId, async (client) => {
    if (!(await lockRecording(client, device))) return "not recording"
    const { rowCount } = await client.query("select 1 from users where id = $1 and password_hash = $2 for share", [
      device.userId,
      passwordHash
    ])
    if (!rowCount) return "password changed"
    await client.query("update account_keys set wrapped_key = $2 where user_id = $1", [device.userId, wrappedKey])
    return "stored"
  })
}

export function readWrappedKey(
  pool: Pool,
  user: Pick<User, "householdId" | "id">
): Promise<{ account: string; wrappedKey: string } | undefined> {
  return inHousehold(pool, user.householdId, async (client) => {
    const { rows } = await client.query<{ account_id: Buffer; wrapped_key: Buffer | null }>(
      "select account_id, wrapped_key from account_keys where user_id = $1",
      [user.id]
    )
    const [row] = rows
    if (!row?.wrapped_key) return undefined
    return { account: row.account_id.toString("base64"), wrappedKey: row.wrapped_key.toString("base64") }
  })
}
