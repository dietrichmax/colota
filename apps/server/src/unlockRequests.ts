/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { randomUUID } from "node:crypto"
import type { Pool } from "pg"
import { hashToken, type User } from "./accounts.ts"
import { inHousehold } from "./db/database.ts"
import type { Device } from "./devices.ts"

/** How long a QR code stays good; the browser asks again with a new key after it. */
const UNLOCK_SECONDS = 120

/** Replaces the session's open request, so only the newest QR code works. */
export async function openUnlockRequest(
  pool: Pool,
  user: User,
  session: string,
  publicKey: Buffer
): Promise<{ id: string; expiresAt: Date }> {
  const { rows } = await inHousehold(pool, user.householdId, (client) =>
    client.query<{ id: string; expiresAt: Date }>(
      `insert into unlock_requests (id, household_id, user_id, session_id, public_key, expires_at)
       select $1, $2, $3, id, $5, now() + make_interval(secs => $6) from sessions where token_hash = decode($4, 'hex')
       on conflict (session_id) do update
         set id = excluded.id, public_key = excluded.public_key, sealed = null, expires_at = excluded.expires_at
       returning id, expires_at as "expiresAt"`,
      [randomUUID(), user.householdId, user.id, hashToken(session), publicKey, UNLOCK_SECONDS]
    )
  )
  return rows[0]
}

export type UnlockState = { kind: "sealed"; sealed: string } | { kind: "waiting" } | { kind: "none" }

/** Hands the session the phone's answer once, so a later read can't take it again. */
export function readUnlockRequest(pool: Pool, user: User, session: string): Promise<UnlockState> {
  return inHousehold(pool, user.householdId, async (client) => {
    const { rows } = await client.query<{ sealed: Buffer | null }>(
      `select r.sealed from unlock_requests r join sessions s on s.id = r.session_id
       where s.token_hash = decode($1, 'hex') and r.expires_at > now()`,
      [hashToken(session)]
    )
    const sealed = rows[0]?.sealed
    if (rows.length === 0) return { kind: "none" }
    if (!sealed) return { kind: "waiting" }
    await client.query(
      "delete from unlock_requests r using sessions s where s.id = r.session_id and s.token_hash = decode($1, 'hex')",
      [hashToken(session)]
    )
    return { kind: "sealed", sealed: sealed.toString("base64") }
  })
}

/** The browser's key and name for a phone of the same user, while nobody answered and the code is good. */
export async function unlockRequestFor(
  pool: Pool,
  device: Device,
  id: string
): Promise<{ publicKey: string; browser: string | null } | undefined> {
  const { rows } = await inHousehold(pool, device.householdId, (client) =>
    client.query<{ public_key: Buffer; label: string | null }>(
      `select r.public_key, s.label from unlock_requests r join sessions s on s.id = r.session_id
       where r.id = $1 and r.user_id = $2 and r.sealed is null and r.expires_at > now()`,
      [id, device.userId]
    )
  )
  return rows[0] && { publicKey: rows[0].public_key.toString("base64"), browser: rows[0].label }
}

/** Keeps the phone's answer for the browser; false once the request is gone, answered or for another user. */
export async function answerUnlockRequest(pool: Pool, device: Device, id: string, sealed: Buffer): Promise<boolean> {
  const { rowCount } = await inHousehold(pool, device.householdId, (client) =>
    client.query(
      `update unlock_requests set sealed = $3
       where id = $1 and user_id = $2 and sealed is null and expires_at > now()`,
      [id, device.userId, sealed]
    )
  )
  return rowCount === 1
}
