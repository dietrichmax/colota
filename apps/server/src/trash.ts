/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { randomUUIDv7 } from "node:crypto"
import type { Pool } from "pg"
import { lockRecording } from "./blocks.ts"
import { inHousehold } from "./db/database.ts"
import type { Device } from "./devices.ts"
import { failure } from "./errors.ts"

/** Days a trashed range can be restored before the recording phone removes it for good. */
export const TRASH_DAYS = 30
const MAX_ENTRIES = 1000
const MAX_SPAN_DAYS = 400
const FIRST_DATE = "2000-01-01"

type Owner = { householdId: string; id: string }

export type TrashEntry = {
  id: string
  from: string
  to: string
  points: number
  trashedAt: Date
  purgeAt: Date
}

const COLUMNS = `id, to_char(from_date, 'YYYY-MM-DD') as "from", to_char(to_date, 'YYYY-MM-DD') as "to", points,
  trashed_at as "trashedAt", purge_at as "purgeAt"`

function isDate(value: string) {
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}
const dayOf = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000

/** Throws 400 unless `from` to `to` are real local dates from 2000 to tomorrow, at most `MAX_SPAN_DAYS` long. */
function checkRange(from: string, to: string) {
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
  const valid =
    isDate(from) &&
    isDate(to) &&
    from >= FIRST_DATE &&
    from <= to &&
    to <= tomorrow &&
    dayOf(to) - dayOf(from) < MAX_SPAN_DAYS
  if (!valid) throw failure(400, "This range of dates is not valid")
}

export async function listTrash(pool: Pool, user: Owner): Promise<TrashEntry[]> {
  const { rows } = await inHousehold(pool, user.householdId, (client) =>
    client.query<TrashEntry>(`select ${COLUMNS} from trash where user_id = $1 order by from_date desc`, [user.id])
  )
  return rows
}

/**
 * Hides the points of `from` to `to` (local dates) recorded until now everywhere; `points` is what the browser counted,
 * for the list.
 */
export function moveToTrash(pool: Pool, user: Owner, from: string, to: string, points: number): Promise<TrashEntry> {
  checkRange(from, to)
  return inHousehold(pool, user.householdId, async (client) => {
    const { rows: count } = await client.query<{ n: string }>("select count(*) as n from trash where user_id = $1", [
      user.id
    ])
    if (Number(count[0].n) >= MAX_ENTRIES) throw failure(409, "The trash is full. Empty it first")
    const { rows } = await client.query<TrashEntry>(
      `insert into trash (id, user_id, household_id, from_date, to_date, points, purge_at)
       values ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7)) returning ${COLUMNS}`,
      [randomUUIDv7(), user.id, user.householdId, from, to, points, TRASH_DAYS]
    )
    return rows[0]
  })
}

/** Shows the points again, unless the phone may already be removing them. */
export async function restoreTrash(pool: Pool, user: Owner, id: string): Promise<"restored" | "due" | "missing"> {
  return inHousehold(pool, user.householdId, async (client) => {
    const { rows } = await client.query<{ due: boolean }>(
      "select purge_at <= now() as due from trash where id = $1 and user_id = $2 for update",
      [id, user.id]
    )
    if (!rows.length) return "missing"
    if (rows[0].due) return "due"
    await client.query("delete from trash where id = $1", [id])
    return "restored"
  })
}

/** Makes every entry due at once, so the recording phone removes them on its next sync. */
export async function emptyTrash(pool: Pool, user: Owner): Promise<void> {
  await inHousehold(pool, user.householdId, (client) =>
    client.query("update trash set purge_at = now() where user_id = $1 and purge_at > now()", [user.id])
  )
}

type PhoneEntry = { id: string; from: string; to: string; trashedAt: number; due: boolean }

/** What a phone hides, and which entries it removes for good because they are due. */
export async function trashOfDevice(pool: Pool, device: Device): Promise<PhoneEntry[]> {
  const { rows } = await inHousehold(pool, device.householdId, (client) =>
    client.query<PhoneEntry>(
      `select id, to_char(from_date, 'YYYY-MM-DD') as "from", to_char(to_date, 'YYYY-MM-DD') as "to",
         floor(extract(epoch from trashed_at))::float8 as "trashedAt", purge_at <= now() as due
       from trash where user_id = $1 order by from_date`,
      [device.userId]
    )
  )
  return rows
}

/**
 * The recording phone says it removed a due entry's points and uploaded the days again without them, so the entry
 * goes. Before that the entry must stay, or the points would show again.
 */
export function purgeTrash(pool: Pool, device: Device, id: string): Promise<"purged" | "not due" | "missing"> {
  return inHousehold(pool, device.householdId, async (client) => {
    if (!(await lockRecording(client, device))) throw failure(403, "Only the recording phone removes trash")
    const { rows } = await client.query<{ due: boolean }>(
      "select purge_at <= now() as due from trash where id = $1 and user_id = $2 for update",
      [id, device.userId]
    )
    if (!rows.length) return "missing"
    if (!rows[0].due) return "not due"
    await client.query("delete from trash where id = $1", [id])
    return "purged"
  })
}
