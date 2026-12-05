/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool } from "pg"
import { hashToken, type User } from "./accounts.ts"
import { inHousehold } from "./db/database.ts"

export const KEPT_DAYS = 7

/** Keeps the browser's sealed recovery key with its session, which logout deletes. */
export async function storeKeptKey(pool: Pool, user: User, session: string, keptKey: Buffer): Promise<void> {
  await inHousehold(pool, user.householdId, (client) =>
    client.query(
      `update sessions set kept_key = $2, kept_until = now() + make_interval(days => $3)
       where token_hash = decode($1, 'hex')`,
      [hashToken(session), keptKey, KEPT_DAYS]
    )
  )
}

export function readKeptKey(pool: Pool, user: User, session: string): Promise<string | undefined> {
  return inHousehold(pool, user.householdId, async (client) => {
    const { rows } = await client.query<{ kept_key: Buffer }>(
      "select kept_key from sessions where token_hash = decode($1, 'hex') and kept_until > now()",
      [hashToken(session)]
    )
    return rows[0]?.kept_key.toString("base64")
  })
}

export async function forgetKeptKey(pool: Pool, user: User, session: string): Promise<void> {
  await inHousehold(pool, user.householdId, (client) =>
    client.query("update sessions set kept_key = null, kept_until = null where token_hash = decode($1, 'hex')", [
      hashToken(session)
    ])
  )
}
