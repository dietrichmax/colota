/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool } from "pg"
import { holdPassword } from "../accounts/accounts.ts"
import { inHousehold } from "../db/database.ts"
import type { Device } from "./devices.ts"
import { failure } from "../errors.ts"

/**
 * A newly paired phone takes over recording under a new phone ID, while the password the route checked against
 * `passwordHash` still holds. The old phone's device goes in the same transaction, so nothing it sends can change the
 * history the new phone reads next.
 */
export function switchPhone(
  pool: Pool,
  device: Device,
  identity: Buffer,
  passwordHash: string
): Promise<"switched" | "already switched"> {
  const user = device.userId
  return inHousehold(pool, device.householdId, async (client) => {
    const locked = await client.query<{ device_identity: Buffer }>(
      "select device_identity from account_keys where user_id = $1 for update",
      [user]
    )
    if (!locked.rowCount) throw failure(404, "This account has no keys yet")
    // After the account row, in the order a wrapped key store takes them, so a reset can't deadlock with it.
    if (!(await holdPassword(client, user, passwordHash))) throw failure(409, "The password changed meanwhile")
    const { rows } = await client.query<{ identity: Buffer | null }>("select identity from devices where id = $1", [
      device.id
    ])
    if (!rows[0]) throw failure(401, "Unknown device")
    const recording = locked.rows[0].device_identity
    // The answer to an earlier send got lost.
    if (rows[0].identity?.equals(identity) && recording.equals(identity)) return "already switched"
    if (rows[0].identity) throw failure(403, "Only a newly paired phone can switch")
    try {
      await client.query("update devices set identity = $2 where id = $1", [device.id, identity])
      await client.query("update account_keys set device_identity = $2 where user_id = $1", [user, identity])
    } catch (error) {
      if ((error as { code?: string }).code === "23505") throw failure(409, "This phone ID is already in use")
      throw error
    }
    await client.query("delete from devices where user_id = $1 and identity = $2", [user, recording])
    return "switched"
  })
}
