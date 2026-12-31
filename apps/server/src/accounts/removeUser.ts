/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool } from "pg"
import { inScope, setScope } from "../db/database.ts"
import type { User } from "./accounts.ts"

type Held = Pick<User, "name" | "email" | "role"> & { days: number; phones: number }

/**
 * Deletes the account with this email unless it is an admin's, and returns what it held. Without `confirmed` it only
 * returns that. Undefined if no account has the email.
 */
export function removeUserByEmail(pool: Pool, email: string, confirmed: boolean): Promise<Held | undefined> {
  const address = email.toLowerCase()
  return inScope(pool, "login_email", address, async (client) => {
    const { rows } = await client.query<{ id: string; household_id: string }>(
      "select id, household_id from users where email = $1",
      [address]
    )
    if (!rows.length) return undefined
    const [{ id, household_id }] = rows
    await setScope(client, "household_id", household_id)
    // A long history takes a while.
    await client.query("set local statement_timeout = 0")
    // An upload holds account_keys before users, so the other order could deadlock with it.
    if (confirmed) await client.query("select 1 from account_keys where user_id = $1 for update", [id])
    const held = await client.query<Held>(
      `select name, email, role,
         (select count(distinct day)::int from blocks where user_id = $1) as days,
         (select count(*)::int from devices where user_id = $1) as phones
       from users where id = $1`,
      [id]
    )
    // Every table with a user's rows deletes them with the user.
    if (confirmed) await client.query("delete from users where id = $1 and role <> 'admin'", [id])
    return held.rows[0]
  })
}
