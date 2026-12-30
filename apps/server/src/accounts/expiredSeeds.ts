/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool } from "pg"
import { inScope } from "../db/database.ts"

/** Deletes the sealed seeds of every household whose time is over: unlock answers no browser took and kept keys. */
export async function deleteExpiredSeeds(pool: Pool): Promise<void> {
  await inScope(pool, "expired_sweep", "on", async (client) => {
    // The policies pick the rows, since a where would need a select policy and the cleanup reads nothing. Sessions
    // come first, as in every delete of a session, which reaches its unlock requests after it.
    await client.query("update sessions set kept_key = null, kept_until = null")
    await client.query("delete from unlock_requests")
  })
}
