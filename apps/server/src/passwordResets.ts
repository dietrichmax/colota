/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool, PoolClient } from "pg"
import { createLogin, createToken, hashToken, holdPassword, type Login, type User } from "./accounts.ts"
import { inHousehold, inScope, setScope } from "./db/database.ts"
import { hashPassword } from "./passwords.ts"

export const RESET_MINUTES = 60

export type Reset = { token: string; expiresAt: Date }

/** Replaces the user's open link, so only the newest one works, also when two are created at once. */
async function replaceReset(client: PoolClient, householdId: string, userId: string): Promise<Reset> {
  const token = createToken()
  await client.query("delete from password_resets where expires_at <= now()")
  const { rows } = await client.query<{ expiresAt: Date }>(
    `insert into password_resets (token_hash, household_id, user_id, expires_at)
     values (decode($1, 'hex'), $2, $3, now() + make_interval(mins => $4))
     on conflict (user_id) do update set token_hash = excluded.token_hash, expires_at = excluded.expires_at
     returning expires_at as "expiresAt"`,
    [hashToken(token), householdId, userId, RESET_MINUTES]
  )
  return { token, expiresAt: rows[0].expiresAt }
}

/** Undefined unless the user is in the admin's household. */
export function createReset(
  pool: Pool,
  admin: User,
  adminHash: string,
  userId: string
): Promise<Reset | "password changed" | undefined> {
  return inHousehold(pool, admin.householdId, async (client) => {
    if (!(await holdPassword(client, admin.id, adminHash))) return "password changed"
    const { rowCount } = await client.query("select 1 from users where id = $1", [userId])
    return rowCount ? replaceReset(client, admin.householdId, userId) : undefined
  })
}

/** For the command in the container, which knows the email but no household. */
export function createResetByEmail(pool: Pool, email: string): Promise<Reset | undefined> {
  const address = email.toLowerCase()
  return inScope(pool, "login_email", address, async (client) => {
    const { rows } = await client.query<{ id: string; household_id: string }>(
      "select id, household_id from users where email = $1",
      [address]
    )
    if (!rows.length) return undefined
    await setScope(client, "household_id", rows[0].household_id)
    return replaceReset(client, rows[0].household_id, rows[0].id)
  })
}

/** The email the link resets, which salts the login key. Checked before the password is hashed, so a wrong link costs no hashing. */
export function resetEmail(pool: Pool, token: string): Promise<string | undefined> {
  const hash = hashToken(token)
  return inScope(pool, "reset_hash", hash, async (client) => {
    const { rows } = await client.query<{ household_id: string; user_id: string }>(
      "select household_id, user_id from password_resets where token_hash = decode($1, 'hex') and expires_at > now()",
      [hash]
    )
    if (!rows.length) return undefined
    await setScope(client, "household_id", rows[0].household_id)
    const users = await client.query<{ email: string }>("select email from users where id = $1", [rows[0].user_id])
    return users.rows[0]?.email
  })
}

/**
 * Sets the new password and ends everything the old one gave: sessions with their kept keys, remembered browsers, an
 * open pairing code and the wrapped key. Paired devices stay. Undefined if the link was used, replaced or has expired.
 */
export async function resetPassword(
  pool: Pool,
  token: string,
  password: string,
  label: string | null
): Promise<{ email: string; login: Login } | undefined> {
  const passwordHash = await hashPassword(password)
  const hash = hashToken(token)
  return inScope(pool, "reset_hash", hash, async (client) => {
    const { rows } = await client.query<{ household_id: string; user_id: string }>(
      "select household_id, user_id from password_resets where token_hash = decode($1, 'hex') and expires_at > now()",
      [hash]
    )
    if (!rows.length) return undefined
    const [{ household_id, user_id }] = rows
    await setScope(client, "household_id", household_id)

    // A second use of the same link waits here and then finds nothing.
    const used = await client.query("delete from password_resets where token_hash = decode($1, 'hex')", [hash])
    if (!used.rowCount) return undefined
    // account_keys before users, as a wrapped key store locks them, or the two could deadlock.
    await client.query("update account_keys set wrapped_key = null where user_id = $1", [user_id])
    const { rows: users } = await client.query<{ email: string }>(
      "update users set password_hash = $2 where id = $1 returning email",
      [user_id, passwordHash]
    )
    for (const table of ["sessions", "browsers", "pairings"]) {
      await client.query(`delete from ${table} where user_id = $1`, [user_id])
    }
    return { email: users[0].email, login: await createLogin(client, household_id, user_id, label) }
  })
}
