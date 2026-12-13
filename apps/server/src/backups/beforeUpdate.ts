/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool } from "pg"
import { fileError } from "./fileError.ts"
import { writeBackup } from "./writeBackup.ts"

/**
 * Saves the database as the server before this one left it, for `migrate` to call before it runs the steps after it,
 * so that server can restore it when the update goes wrong. Before the setup there is nothing to save.
 */
export async function backUpBeforeUpdate(pool: Pool, dir: string): Promise<string | undefined> {
  try {
    if (!(await pool.query("select 1 from setup")).rowCount) return undefined
    return await writeBackup(pool, dir, "before-update")
  } catch (error) {
    const { message } = fileError(error, undefined, dir)
    throw new Error(`Backing up before the update didn't work, so the database stays as it was: ${message}`)
  }
}
