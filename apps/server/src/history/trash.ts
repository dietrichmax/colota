/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool, PoolClient } from "pg"
import { lockRecording } from "./blocks.ts"
import { inHousehold } from "../db/database.ts"
import type { Device } from "../devices/devices.ts"
import { failure } from "../errors.ts"

/** Days an entry can be restored before the recording phone removes its points for good. */
const TRASH_DAYS = 30
const MAX_ENTRIES = 1000
/** Sealed bytes of a user's entries, so the list stays under the 12 MiB a phone reads of one answer. */
const MAX_BYTES = 8 * 1024 * 1024

type Owner = { householdId: string; id: string }

/** `sealed` says which points the entry hides, which only the account's browsers and phones can read. */
type TrashEntry = { id: string; sealed: string; trashedAt: Date; purgeAt: Date }

const COLUMNS = `id, sealed, trashed_at as "trashedAt", purge_at as "purgeAt"`

type Stored<T> = Omit<T, "sealed"> & { sealed: Buffer }
const answerOf = <T extends { sealed: string }>(row: Stored<T>) => ({ ...row, sealed: row.sealed.toString("base64") })

export async function listTrash(pool: Pool, user: Owner): Promise<TrashEntry[]> {
  const { rows } = await inHousehold(pool, user.householdId, (client) =>
    client.query<Stored<TrashEntry>>(`select ${COLUMNS} from trash where user_id = $1 order by trashed_at desc, id`, [
      user.id
    ])
  )
  return rows.map(answerOf)
}

/**
 * Stores an entry, which hides points recorded until now everywhere. The writer draws the ID, so a second try after a
 * lost answer gets the entry the first one stored.
 */
async function storeEntry(client: PoolClient, user: Owner, id: string, sealed: Buffer): Promise<TrashEntry> {
  const stored = () =>
    client.query<Stored<TrashEntry>>(`select ${COLUMNS} from trash where id = $1 and user_id = $2`, [id, user.id])
  const { rows: earlier } = await stored()
  if (earlier.length) return answerOf(earlier[0])
  const { rows: held } = await client.query<{ entries: string; bytes: string }>(
    "select count(*) as entries, coalesce(sum(octet_length(sealed)), 0) as bytes from trash where user_id = $1",
    [user.id]
  )
  if (Number(held[0].entries) >= MAX_ENTRIES || Number(held[0].bytes) + sealed.length > MAX_BYTES) {
    throw failure(409, "The trash is full. Empty it first")
  }
  await client.query(
    `insert into trash (id, user_id, household_id, sealed, purge_at)
     values ($1, $2, $3, $4, now() + make_interval(days => $5)) on conflict (id) do nothing`,
    [id, user.id, user.householdId, sealed, TRASH_DAYS]
  )
  const { rows } = await stored()
  if (!rows.length) throw failure(409, "This ID is taken")
  return answerOf(rows[0])
}

export const moveToTrash = (pool: Pool, user: Owner, id: string, sealed: Buffer): Promise<TrashEntry> =>
  inHousehold(pool, user.householdId, (client) => storeEntry(client, user, id, sealed))

/** Stores an entry for what the user deleted on the recording phone; any other device gets 403. */
export async function trashFromPhone(pool: Pool, device: Device, id: string, sealed: Buffer): Promise<void> {
  await inHousehold(pool, device.householdId, async (client) => {
    await lockRecording(client, device)
    await storeEntry(client, { householdId: device.householdId, id: device.userId }, id, sealed)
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

type PhoneEntry = { id: string; sealed: string; trashedAt: number; due: boolean }

/** What a phone hides, and which entries it removes for good because they are due. */
export async function trashOfDevice(pool: Pool, device: Device): Promise<PhoneEntry[]> {
  const { rows } = await inHousehold(pool, device.householdId, (client) =>
    client.query<Stored<PhoneEntry>>(
      `select id, sealed, floor(extract(epoch from trashed_at))::float8 as "trashedAt", purge_at <= now() as due
       from trash where user_id = $1 order by trashed_at, id`,
      [device.userId]
    )
  )
  return rows.map(answerOf)
}

/**
 * The recording phone says it removed a due entry's points and uploaded the days again without them, so the entry
 * goes. Before that the entry must stay, or the points would show again.
 */
export function purgeTrash(pool: Pool, device: Device, id: string): Promise<"purged" | "not due" | "missing"> {
  return inHousehold(pool, device.householdId, async (client) => {
    await lockRecording(client, device)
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
