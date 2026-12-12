/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool, PoolClient } from "pg"
import { lockRecording } from "./blocks.ts"
import { inHousehold } from "./db/database.ts"
import type { Device } from "./devices.ts"
import { failure } from "./errors.ts"
import type { Browser } from "./history.ts"

type Owner = { householdId: string; userId: string }

async function needKeys(client: PoolClient, owner: Owner) {
  const { rowCount } = await client.query("select 1 from account_keys where user_id = $1", [owner.userId])
  if (!rowCount) throw failure(404, "This account has no keys yet")
}

/** The sealed list and how many writes it has seen; version 0 and no list before the first. */
export function readPlaces(pool: Pool, owner: Owner): Promise<{ version: number; places: string | null }> {
  return inHousehold(pool, owner.householdId, async (client) => {
    await needKeys(client, owner)
    const { rows } = await client.query<{ version: number; places: Buffer }>(
      "select version, places from places where user_id = $1",
      [owner.userId]
    )
    return rows[0]
      ? { version: rows[0].version, places: rows[0].places.toString("base64") }
      : { version: 0, places: null }
  })
}

/**
 * Replaces the list when `version` is still the stored one, so a writer that read an older list gets 409 and repeats
 * its change on the new one instead of dropping another writer's. Answers the new version. Of the phones only the
 * recording one writes, since it holds the seed; another paired one could only leave a list nobody opens.
 */
export function storePlaces(pool: Pool, writer: Browser | Device, version: number, places: Buffer): Promise<number> {
  const owner = { householdId: writer.householdId, userId: writer.userId }
  return inHousehold(pool, owner.householdId, async (client) => {
    await needKeys(client, owner)
    if (!("browser" in writer) && !(await lockRecording(client, writer))) {
      throw failure(403, "Only the recording phone changes the places")
    }
    const { rowCount } =
      version === 0
        ? await client.query(
            `insert into places (user_id, household_id, version, places) values ($1, $2, 1, $3)
             on conflict do nothing`,
            [owner.userId, owner.householdId, places]
          )
        : await client.query(
            "update places set places = $3, version = version + 1 where user_id = $1 and version = $2",
            [owner.userId, version, places]
          )
    if (!rowCount) throw failure(409, "The places changed meanwhile")
    return version + 1
  })
}
