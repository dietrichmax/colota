/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { randomUUIDv7 } from "node:crypto"
import type { Pool } from "pg"
import { createLogin, createToken, hashToken, type Login, type User } from "./accounts.ts"
import { inHousehold, inScope, setScope } from "../db/database.ts"
import { failure } from "../errors.ts"
import { hashPassword } from "./passwords.ts"

const INVITE_DAYS = 7

type Invite = { id: string; expiresAt: Date }

export function createInvite(pool: Pool, admin: User): Promise<Invite & { token: string }> {
  const token = createToken()
  return inHousehold(pool, admin.householdId, async (client) => {
    await client.query("delete from invites where expires_at <= now()")
    const { rows } = await client.query<Invite>(
      `insert into invites (id, token_hash, household_id, expires_at)
       values ($1, decode($2, 'hex'), $3, now() + make_interval(days => $4))
       returning id, expires_at as "expiresAt"`,
      [randomUUIDv7(), hashToken(token), admin.householdId, INVITE_DAYS]
    )
    return { ...rows[0], token }
  })
}

export async function listInvites(pool: Pool, admin: User): Promise<Invite[]> {
  const { rows } = await inHousehold(pool, admin.householdId, (client) =>
    client.query<Invite>(
      `select id, expires_at as "expiresAt" from invites where expires_at > now() order by expires_at`
    )
  )
  return rows
}

export async function cancelInvite(pool: Pool, admin: User, id: string): Promise<boolean> {
  const { rowCount } = await inHousehold(pool, admin.householdId, (client) =>
    client.query("delete from invites where id = $1", [id])
  )
  return rowCount === 1
}

/** Accepting asks this before it hashes the password, so a wrong link costs no hashing. */
export function isOpenInvite(pool: Pool, token: string): Promise<boolean> {
  const hash = hashToken(token)
  return inScope(pool, "invite_hash", hash, async (client) => {
    const { rowCount } = await client.query(
      "select 1 from invites where token_hash = decode($1, 'hex') and expires_at > now()",
      [hash]
    )
    return rowCount === 1
  })
}

/** Creates a user in the invite's household. Undefined if the invite was used, cancelled or has expired. */
export async function acceptInvite(
  pool: Pool,
  token: string,
  name: string,
  email: string,
  password: string,
  label: string | null
): Promise<Login | undefined> {
  const passwordHash = await hashPassword(password)
  const hash = hashToken(token)
  const userId = randomUUIDv7()
  return inScope(pool, "invite_hash", hash, async (client) => {
    const { rows } = await client.query<{ household_id: string }>(
      "select household_id from invites where token_hash = decode($1, 'hex') and expires_at > now()",
      [hash]
    )
    if (!rows.length) return undefined
    const householdId = rows[0].household_id
    await setScope(client, "household_id", householdId)

    // Someone else with the same link waits here and then finds nothing.
    const used = await client.query("delete from invites where token_hash = decode($1, 'hex')", [hash])
    if (!used.rowCount) return undefined
    try {
      await client.query(
        `insert into users (id, household_id, name, email, password_hash, role)
         values ($1, $2, $3, $4, $5, 'user')`,
        [userId, householdId, name, email.toLowerCase(), passwordHash]
      )
    } catch (error) {
      // The invite stays usable, because the transaction is rolled back.
      if ((error as { constraint?: string }).constraint === "users_email_key") {
        throw failure(409, "This email is already in use")
      }
      throw error
    }
    return createLogin(client, householdId, userId, label)
  })
}
