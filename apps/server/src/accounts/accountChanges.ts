/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool } from "pg"
import { inHousehold } from "../db/database.ts"
import { failure } from "../errors.ts"
import { type Login, replaceLogins, type User } from "./accounts.ts"

export async function renameUser(pool: Pool, user: User, name: string): Promise<void> {
  await inHousehold(pool, user.householdId, (client) =>
    client.query("update users set name = $2 where id = $1", [user.id, name])
  )
}

type NewLogin = { email: string; passwordHash: string; wrappedKey: Buffer | null }

/**
 * Sets the email, lowercased, and the password together, since the email salts the login key, and stores the seed the
 * browser wrapped with both, or none. Only while `checkedHash` is still the user's password: a reset that came meanwhile
 * ended this session, so the change answers 401.
 */
export function changeLogin(
  pool: Pool,
  user: User,
  checkedHash: string,
  next: NewLogin,
  label: string | null
): Promise<Login> {
  return inHousehold(pool, user.householdId, async (client) => {
    // account_keys before users, as a wrapped key store locks them, or the two could deadlock.
    await client.query("update account_keys set wrapped_key = $2 where user_id = $1", [user.id, next.wrappedKey])
    try {
      const { rowCount } = await client.query(
        "update users set email = $3, password_hash = $4 where id = $1 and password_hash = $2",
        [user.id, checkedHash, next.email, next.passwordHash]
      )
      if (!rowCount) throw failure(401, "Signed out")
    } catch (error) {
      if ((error as { constraint?: string }).constraint === "users_email_key") {
        throw failure(409, "Another account on this server uses this email")
      }
      throw error
    }
    return replaceLogins(client, user.householdId, user.id, label)
  })
}
