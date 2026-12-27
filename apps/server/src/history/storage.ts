/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool } from "pg"
import type { User } from "../accounts/accounts.ts"
import { storedBytes } from "./blocks.ts"
import { inHouseholdSnapshot } from "../db/database.ts"

type Usage = { id: string; used: number }

type Storage = {
  used: number
  days: number
  limit: number
  /** Admins only: every user of the household. */
  household: Usage[] | null
}

/** The space the user's history takes, counted as the upload limit counts it. */
export function readStorage(pool: Pool, user: User, limit: number): Promise<Storage> {
  const admin = user.role === "admin"
  return inHouseholdSnapshot(pool, user.householdId, async (client) => {
    const { rows: users } = await client.query<{ id: string }>("select id from users where $1 or id = $2", [
      admin,
      user.id
    ])
    const usages: Usage[] = []
    for (const { id } of users) usages.push({ id, used: await storedBytes(client, id) })
    const { rows } = await client.query<{ days: number }>(
      "select count(distinct day)::int as days from blocks where user_id = $1",
      [user.id]
    )
    const { used } = usages.find(({ id }) => id === user.id)!
    return { used, days: rows[0].days, limit, household: admin ? usages : null }
  })
}
