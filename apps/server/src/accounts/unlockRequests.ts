/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { randomUUID } from "node:crypto"
import type { Pool } from "pg"
import { hashToken, type User } from "./accounts.ts"
import { inHousehold } from "../db/database.ts"
import type { Device } from "../devices/devices.ts"
import { failure } from "../errors.ts"

/** How long a QR code stays good; the browser shows a new one with a new key after it. */
const UNLOCK_SECONDS = 120

/** Replaces the session's open request, so only the newest QR code works. */
export async function openUnlockRequest(
  pool: Pool,
  user: User,
  session: string
): Promise<{ id: string; expiresAt: Date }> {
  const { rows } = await inHousehold(pool, user.householdId, async (client) => {
    // Before the session: an email change locks the user and then deletes the sessions.
    await client.query("select 1 from users where id = $1 for key share", [user.id])
    return client.query<{ id: string; expiresAt: Date }>(
      `insert into unlock_requests (id, household_id, user_id, session_id, expires_at)
       select $1, $2, $3, id, now() + make_interval(secs => $5)
       from sessions where token_hash = decode($4, 'hex') for key share
       on conflict (session_id) do update set id = excluded.id, sealed = null, expires_at = excluded.expires_at
       returning id, expires_at as "expiresAt"`,
      [randomUUID(), user.householdId, user.id, hashToken(session), UNLOCK_SECONDS]
    )
  })
  // A sign-out, a password reset or an email change meanwhile deleted the session.
  if (!rows[0]) throw failure(401, "Signed out")
  return rows[0]
}

type UnlockState = { kind: "sealed"; sealed: string } | { kind: "waiting" } | { kind: "none" }

/** Hands the session's request its phone's answer once, so a later read or another tab can't take it again. */
export function readUnlockRequest(pool: Pool, user: User, session: string, id: string): Promise<UnlockState> {
  return inHousehold(pool, user.householdId, async (client) => {
    const own = "r.id = $2 and s.token_hash = decode($1, 'hex') and r.expires_at > now()"
    const taken = await client.query<{ sealed: Buffer }>(
      `delete from unlock_requests r using sessions s
       where s.id = r.session_id and ${own} and r.sealed is not null returning r.sealed`,
      [hashToken(session), id]
    )
    if (taken.rows[0]) return { kind: "sealed", sealed: taken.rows[0].sealed.toString("base64") }
    const open = await client.query(
      `select 1 from unlock_requests r join sessions s on s.id = r.session_id where ${own}`,
      [hashToken(session), id]
    )
    return open.rowCount === 0 ? { kind: "none" } : { kind: "waiting" }
  })
}

/** The browser's name for a phone of the same user, while nobody answered and the code is good. */
export async function unlockRequestFor(
  pool: Pool,
  device: Device,
  id: string
): Promise<{ browser: string | null } | undefined> {
  const { rows } = await inHousehold(pool, device.householdId, (client) =>
    client.query<{ label: string | null }>(
      `select s.label from unlock_requests r join sessions s on s.id = r.session_id
       where r.id = $1 and r.user_id = $2 and r.sealed is null and r.expires_at > now()`,
      [id, device.userId]
    )
  )
  return rows[0] && { browser: rows[0].label }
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
