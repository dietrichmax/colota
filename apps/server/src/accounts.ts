/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createHash, randomBytes, randomUUIDv7 } from "node:crypto"
import type { Pool, PoolClient } from "pg"
import { inHousehold, inScope, setScope } from "./database.ts"
import { hashPassword, verifyPassword } from "./passwords.ts"

export const SESSION_DAYS = 30

export type User = { id: string; householdId: string; name: string; email: string; role: "admin" | "user" }

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex")

async function createSession(client: PoolClient, householdId: string, userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url")
  await client.query("delete from sessions where expires_at <= now()")
  await client.query(
    `insert into sessions (token_hash, household_id, user_id, expires_at)
     values (decode($1, 'hex'), $2, $3, now() + make_interval(days => $4))`,
    [hashToken(token), householdId, userId, SESSION_DAYS]
  )
  return token
}

export async function setUp(pool: Pool, name: string, email: string, password: string): Promise<string | undefined> {
  const done = await pool.query("select 1 from setup")
  if (done.rowCount) return undefined

  const passwordHash = await hashPassword(password)
  const householdId = randomUUIDv7()
  const userId = randomUUIDv7()
  return inHousehold(pool, householdId, async (client) => {
    // A second setup waits here for the first.
    const first = await client.query("insert into setup default values on conflict do nothing")
    if (!first.rowCount) return undefined

    await client.query("insert into households (id, name) values ($1, $2)", [householdId, name])
    await client.query(
      `insert into users (id, household_id, name, email, password_hash, role)
       values ($1, $2, $3, $4, $5, 'admin')`,
      [userId, householdId, name, email.toLowerCase(), passwordHash]
    )
    return createSession(client, householdId, userId)
  })
}

export async function logIn(pool: Pool, email: string, password: string): Promise<string | undefined> {
  const address = email.toLowerCase()
  const user = await inScope(pool, "login_email", address, async (client) => {
    const { rows } = await client.query<{ id: string; household_id: string; password_hash: string }>(
      "select id, household_id, password_hash from users where email = $1",
      [address]
    )
    return rows[0] as (typeof rows)[0] | undefined
  })
  const correct = await verifyPassword(password, user?.password_hash)
  if (!user || !correct) return undefined
  return inHousehold(pool, user.household_id, (client) => createSession(client, user.household_id, user.id))
}

export function findSession(pool: Pool, token: string): Promise<{ user: User; renewed: boolean } | undefined> {
  const hash = hashToken(token)
  return inScope(pool, "session_hash", hash, async (client) => {
    const { rows: sessions } = await client.query<{ household_id: string; user_id: string }>(
      "select household_id, user_id from sessions where token_hash = decode($1, 'hex') and expires_at > now()",
      [hash]
    )
    if (!sessions.length) return undefined
    const [{ household_id, user_id }] = sessions

    await setScope(client, "household_id", household_id)
    const { rows } = await client.query<User>(
      `select id, household_id as "householdId", name, email, role from users where id = $1`,
      [user_id]
    )
    if (!rows.length) return undefined
    // At most once a day.
    const { rowCount } = await client.query(
      `update sessions set expires_at = now() + make_interval(days => $2)
       where token_hash = decode($1, 'hex') and expires_at < now() + make_interval(days => $2 - 1)`,
      [hash, SESSION_DAYS]
    )
    return { user: rows[0], renewed: rowCount === 1 }
  })
}

export async function logOut(pool: Pool, user: User, token: string): Promise<void> {
  await inHousehold(pool, user.householdId, (client) =>
    client.query("delete from sessions where token_hash = decode($1, 'hex')", [hashToken(token)])
  )
}
