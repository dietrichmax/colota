/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { randomUUIDv7 } from "node:crypto"
import type { Pool } from "pg"
import { createToken, hashToken, holdPassword, type User } from "../accounts/accounts.ts"
import { inHousehold, inScope, setScope } from "../db/database.ts"

const PAIRING_MINUTES = 10

export type Device = { id: string; householdId: string; userId: string; name: string }

/**
 * Replaces the user's open code, so only the newest QR code works, also when two are created at once. Undefined if the
 * password changed since `passwordHash` was checked.
 */
export function createPairing(
  pool: Pool,
  user: User,
  passwordHash: string
): Promise<{ code: string; expiresAt: Date } | undefined> {
  const code = createToken()
  return inHousehold(pool, user.householdId, async (client) => {
    if (!(await holdPassword(client, user.id, passwordHash))) return undefined
    await client.query("delete from pairings where expires_at <= now()")
    const { rows } = await client.query<{ expiresAt: Date }>(
      `insert into pairings (code_hash, household_id, user_id, expires_at)
       values (decode($1, 'hex'), $2, $3, now() + make_interval(mins => $4))
       on conflict (user_id) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at
       returning expires_at as "expiresAt"`,
      [hashToken(code), user.householdId, user.id, PAIRING_MINUTES]
    )
    return { code, expiresAt: rows[0].expiresAt }
  })
}

export async function cancelPairing(pool: Pool, user: User): Promise<void> {
  await inHousehold(pool, user.householdId, (client) =>
    client.query("delete from pairings where user_id = $1", [user.id])
  )
}

/**
 * Trades a pairing code for a device token, with the email of the account it joins. Undefined if the code is wrong,
 * used or has expired.
 */
export function pair(
  pool: Pool,
  code: string,
  name: string
): Promise<{ id: string; token: string; email: string } | undefined> {
  const hash = hashToken(code)
  return inScope(pool, "pairing_hash", hash, async (client) => {
    const { rows } = await client.query<{ household_id: string; user_id: string }>(
      "select household_id, user_id from pairings where code_hash = decode($1, 'hex') and expires_at > now()",
      [hash]
    )
    if (!rows.length) return undefined
    const [{ household_id, user_id }] = rows
    await setScope(client, "household_id", household_id)
    // Before the code: an email change locks the user and then deletes the code, which a pairing holding it deadlocks.
    await client.query("select 1 from users where id = $1 for key share", [user_id])

    // A second phone with the same code waits here and then finds nothing.
    const used = await client.query("delete from pairings where code_hash = decode($1, 'hex')", [hash])
    if (!used.rowCount) return undefined
    const id = randomUUIDv7()
    const token = createToken()
    await client.query(
      `insert into devices (id, token_hash, household_id, user_id, name)
       values ($1, decode($2, 'hex'), $3, $4, $5)`,
      [id, hashToken(token), household_id, user_id, name]
    )
    const user = await client.query<{ email: string }>("select email from users where id = $1", [user_id])
    return { id, token, email: user.rows[0].email }
  })
}

export function findDevice(pool: Pool, token: string): Promise<Device | undefined> {
  const hash = hashToken(token)
  return inScope(pool, "device_hash", hash, async (client) => {
    const { rows } = await client.query<Device>(
      `select id, household_id as "householdId", user_id as "userId", name
       from devices where token_hash = decode($1, 'hex')`,
      [hash]
    )
    if (!rows.length) return undefined
    await setScope(client, "household_id", rows[0].householdId)
    // At most once a minute.
    await client.query(
      `update devices set last_used_at = now()
       where id = $1 and (last_used_at is null or last_used_at < now() - interval '1 minute')`,
      [rows[0].id]
    )
    return rows[0]
  })
}

/**
 * `recording` marks the recording phone: removing it stops recording until a phone switch. `identity` is the phone ID
 * its blocks carry as `device`, null until it registers or switches, `lastDay` the newest UTC day holding them and
 * `status` its sealed status, null until it sends one.
 */
export async function listDevices(
  pool: Pool,
  user: User
): Promise<
  {
    id: string
    name: string
    createdAt: Date
    lastUsedAt: Date | null
    identity: string | null
    lastDay: number | null
    recording: boolean
    mailWhenSilent: boolean
    status: string | null
  }[]
> {
  const { rows } = await inHousehold(pool, user.householdId, (client) =>
    client.query(
      `select d.id, d.name, d.created_at as "createdAt", d.last_used_at as "lastUsedAt",
         encode(d.identity, 'base64') as identity,
         (select max(b.day) from blocks b where b.user_id = d.user_id and b.device_identity = d.identity) as "lastDay",
         exists (select 1 from account_keys a where a.user_id = d.user_id and a.device_identity = d.identity) as recording,
         d.mail_when_silent as "mailWhenSilent", d.status
       from devices d where d.user_id = $1 order by d.created_at`,
      [user.id]
    )
  )
  return rows.map((row) => ({ ...row, status: row.status?.toString("base64") ?? null }))
}

/** Replaces what the device last said about itself, which the server can't open. False once the device is gone. */
export async function storeStatus(pool: Pool, device: Device, status: Buffer): Promise<boolean> {
  const { rowCount } = await inHousehold(pool, device.householdId, (client) =>
    client.query("update devices set status = $2 where id = $1", [device.id, status])
  )
  return rowCount === 1
}

/** Whether the user's own device mails them once it sends nothing for 24 hours. False if it isn't theirs. */
export async function setMailWhenSilent(pool: Pool, user: User, id: string, on: boolean): Promise<boolean> {
  const { rowCount } = await inHousehold(pool, user.householdId, (client) =>
    client.query("update devices set mail_when_silent = $3 where id = $1 and user_id = $2", [id, user.id, on])
  )
  return rowCount === 1
}

/**
 * Its token stops working at once, and a running upload finishes first, because it holds the device row. The device's
 * blocks stay: they belong to the account's history.
 */
export async function removeDevice(pool: Pool, householdId: string, userId: string, id: string): Promise<boolean> {
  const { rowCount } = await inHousehold(pool, householdId, (client) =>
    client.query("delete from devices where id = $1 and user_id = $2", [id, userId])
  )
  return rowCount === 1
}
