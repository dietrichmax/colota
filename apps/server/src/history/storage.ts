/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool } from "pg"
import type { User } from "../accounts/accounts.ts"
import { storedBytes } from "./blocks.ts"
import { inHouseholdSnapshot } from "../db/database.ts"

type Usage = { id: string; name: string; email: string; used: number; days: number }

type Storage = {
  used: number
  days: number
  limit: number | null
  /** Admins only: every user of the household and the whole database, which holds the other households too. */
  household: { users: Usage[]; database: number } | null
}

/** The space the user's history takes, counted as the upload limit counts it. */
export function readStorage(pool: Pool, user: User, limit: number | undefined): Promise<Storage> {
  const admin = user.role === "admin"
  return inHouseholdSnapshot(pool, user.householdId, async (client) => {
    const { rows } = await client.query<{ id: string; name: string; email: string; days: string }>(
      `select id, name, email, (select count(distinct day) from blocks where user_id = users.id) as days
         from users where $1 or id = $2 order by created_at`,
      [admin, user.id]
    )
    const users: Usage[] = []
    for (const row of rows) users.push({ ...row, used: await storedBytes(client, row.id), days: Number(row.days) })
    const own = users.find((usage) => usage.id === user.id)!
    let household: Storage["household"] = null
    if (admin) {
      const { rows } = await client.query<{ size: string }>("select pg_database_size(current_database()) as size")
      household = { users, database: Number(rows[0].size) }
    }
    return { used: own.used, days: own.days, limit: limit ?? null, household }
  })
}
