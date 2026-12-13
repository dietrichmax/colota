/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool, PoolClient } from "pg"
import { setScope } from "../db/database.ts"
import {
  BACKUP_LOCK,
  backupTables,
  checkHeader,
  cutOff,
  gzipLines,
  parseHeader,
  type BackupHeader
} from "./backupFile.ts"
import { saveRows } from "./writeBackup.ts"

/** Rows go to PostgreSQL in JSON arrays of about this many characters. */
const BATCH_CHARS = 8_000_000
const LOCK_TRIES = 5

/**
 * Opens the transaction with every table locked. Requests lock their tables in different orders, so one of them can
 * deadlock with the restore, which then starts again.
 */
async function lockTables(client: PoolClient, header: BackupHeader) {
  for (let tries = 1; ; tries++) {
    await client.query("begin")
    try {
      await client.query("set local statement_timeout = 0")
      await client.query("set local idle_in_transaction_session_timeout = 0")
      await client.query(`select pg_advisory_xact_lock(${BACKUP_LOCK})`)
      const tables = await backupTables(client)
      checkHeader(header, tables)
      await client.query(`lock table ${tables.map(({ name }) => `"${name}"`).join(", ")} in access exclusive mode`)
      return tables
    } catch (error) {
      await client.query("rollback")
      if (tries === LOCK_TRIES || (error as { code?: string }).code !== "40P01") throw error
    }
  }
}

/**
 * Replaces every household's rows with the backup's in one transaction, so a backup that doesn't fit or doesn't read
 * to its end changes nothing. Sessions, devices and keys come back as they were, so a restore is also a rollback.
 * With `saveIn`, a set-up server's rows are saved there first, under the same locks.
 */
export async function restoreBackup(
  pool: Pool,
  file: string,
  saveIn?: string
): Promise<{ header: BackupHeader; saved?: string }> {
  const lines = gzipLines(file)
  const client = await pool.connect()
  try {
    const header = parseHeader((await lines.next()).value || undefined)
    const tables = await lockTables(client, header)
    await setScope(client, "backup", "on")
    const setUp = Boolean((await client.query("select 1 from setup")).rowCount)
    const saved = saveIn && setUp ? await saveRows(client, saveIn, "before-restore") : undefined
    // The owner reads and writes past row-level security only while it isn't forced.
    const forced = tables.filter((table) => table.forced)
    for (const { name } of forced) await client.query(`alter table "${name}" no force row level security`)
    // Unlike truncate, delete leaves the old rows to a request whose snapshot began before the restore.
    for (const { name } of tables.toReversed()) await client.query(`delete from "${name}"`)
    for (const { name, rows } of header.tables) {
      let batch: string[] = []
      let chars = 0
      const insert = async () => {
        if (!batch.length) return
        await client.query(`insert into "${name}" select * from json_populate_recordset(null::"${name}", $1::json)`, [
          `[${batch.join(",")}]`
        ])
        batch = []
        chars = 0
      }
      for (let row = 0; row < rows; row++) {
        const line = await lines.next()
        if (line.done) throw cutOff()
        batch.push(line.value)
        chars += line.value.length
        if (chars >= BATCH_CHARS) await insert()
      }
      await insert()
    }
    if (!(await lines.next()).done) throw cutOff()
    for (const { name } of forced) await client.query(`alter table "${name}" force row level security`)
    await client.query("commit")
    return { header, saved }
  } finally {
    // Ending the connection also rolls back a restore that failed.
    client.release(true)
    await lines.return(undefined)
  }
}
