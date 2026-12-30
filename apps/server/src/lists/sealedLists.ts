/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool, PoolClient } from "pg"
import { lockRecording, type Owner } from "../history/blocks.ts"
import { inHousehold } from "../db/database.ts"
import type { Device } from "../devices/devices.ts"
import { failure } from "../errors.ts"
import type { Browser } from "../history/history.ts"

/** A list its writers seal and replace whole (FORMATS.md), one row per user in `table`. */
export type SealedList = {
  path: string
  table: "places" | "trip_edits" | "photos" | "photo_choices"
  column: "places" | "edits" | "photos" | "choices"
  noun: string
}

export const PLACES: SealedList = { path: "places", table: "places", column: "places", noun: "places" }
export const TRIP_EDITS: SealedList = { path: "trip-edits", table: "trip_edits", column: "edits", noun: "trip edits" }
export const PHOTOS: SealedList = { path: "photos", table: "photos", column: "photos", noun: "photos" }
export const PHOTO_CHOICES: SealedList = {
  path: "photo-choices",
  table: "photo_choices",
  column: "choices",
  noun: "photo choices"
}

async function needKeys(client: PoolClient, owner: Owner) {
  const { rowCount } = await client.query("select 1 from account_keys where user_id = $1", [owner.userId])
  if (!rowCount) throw failure(404, "This account has no keys yet")
}

/** The sealed list and how many writes it has seen; version 0 and no list before the first. */
export function readList(
  pool: Pool,
  owner: Owner,
  list: SealedList
): Promise<{ version: number; sealed: string | null }> {
  return inHousehold(pool, owner.householdId, async (client) => {
    await needKeys(client, owner)
    const { rows } = await client.query<{ version: number; sealed: Buffer }>(
      `select version, ${list.column} as sealed from ${list.table} where user_id = $1`,
      [owner.userId]
    )
    return rows[0]
      ? { version: rows[0].version, sealed: rows[0].sealed.toString("base64") }
      : { version: 0, sealed: null }
  })
}

/**
 * Replaces the list when `version` is still the stored one, so a writer that read an older list gets 409 and repeats
 * its change on the new one instead of dropping another writer's. Answers the new version. Of the phones only the
 * recording one writes, since it holds the seed; another paired one could only leave a list nobody opens.
 */
export function storeList(
  pool: Pool,
  writer: Browser | Device,
  list: SealedList,
  version: number,
  sealed: Buffer
): Promise<number> {
  const owner = { householdId: writer.householdId, userId: writer.userId }
  return inHousehold(pool, owner.householdId, async (client) => {
    await needKeys(client, owner)
    if (!("browser" in writer)) await lockRecording(client, writer)
    const { rowCount } =
      version === 0
        ? await client.query(
            `insert into ${list.table} (user_id, household_id, version, ${list.column}) values ($1, $2, 1, $3)
             on conflict do nothing`,
            [owner.userId, owner.householdId, sealed]
          )
        : await client.query(
            `update ${list.table} set ${list.column} = $3, version = version + 1 where user_id = $1 and version = $2`,
            [owner.userId, version, sealed]
          )
    if (!rowCount) throw failure(409, `The ${list.noun} changed meanwhile`)
    return version + 1
  })
}
