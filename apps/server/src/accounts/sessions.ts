/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool } from "pg"
import { hashToken, type User } from "./accounts.ts"
import { inHousehold } from "../db/database.ts"

type Session = {
  id: string
  label: string | null
  current: boolean
  lastUsedAt: Date
  keptUntil: Date | null
}

/**
 * The user's own sessions, this one first. The id names a session but can't stand in for its cookie. The last use
 * moves at most once a day.
 */
export async function listSessions(pool: Pool, user: User, token: string): Promise<Session[]> {
  const { rows } = await inHousehold(pool, user.householdId, (client) =>
    client.query<Session>(
      `select id, label, token_hash = decode($2, 'hex') as current, last_used_at as "lastUsedAt",
         case when kept_until > now() then least(kept_until, expires_at) end as "keptUntil"
       from sessions where user_id = $1 and expires_at > now()
       order by current desc, last_used_at desc`,
      [user.id, hashToken(token)]
    )
  )
  return rows
}

/** Signs that browser out: its next request is refused, and its kept key goes with the row. */
export async function endSession(pool: Pool, user: User, id: string): Promise<boolean> {
  const { rowCount } = await inHousehold(pool, user.householdId, (client) =>
    client.query("delete from sessions where id = $1 and user_id = $2 and expires_at > now()", [id, user.id])
  )
  return rowCount === 1
}
