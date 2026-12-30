/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool, PoolClient } from "pg"
import { MIGRATIONS_LOCK, markVersion, runSteps, setScope } from "../db/database.ts"
import { migrations } from "../db/migrations.ts"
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
 * Every table, the unlogged and `migrations` included, quoted for a statement that takes several; `setup` first, which
 * a snapshot read locks before it begins, then `sessions`, which every signed-in request reads before `users`.
 */
async function allTables(client: PoolClient, but = "") {
  const { rows } = await client.query<{ name: string }>(
    `select relname as name from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')
       and relname <> $1 order by relname <> 'setup', relname <> 'sessions'`,
    [but]
  )
  return rows.map(({ name }) => `"${name}"`).join(", ")
}

/**
 * Opens the transaction with every table locked. Requests lock their tables in different orders, so one of them can
 * deadlock with the restore, which then starts again. An `older` backup's tables are checked once they are rebuilt.
 */
async function lockTables(client: PoolClient, header: BackupHeader, older: boolean) {
  for (let tries = 1; ; tries++) {
    await client.query("begin")
    try {
      await client.query("set local statement_timeout = 0")
      await client.query("set local idle_in_transaction_session_timeout = 0")
      // In `migrate`'s order, whose backup before an update waits for BACKUP_LOCK.
      await client.query(`select pg_advisory_xact_lock(${MIGRATIONS_LOCK})`)
      await client.query(`select pg_advisory_xact_lock(${BACKUP_LOCK})`)
      const tables = await backupTables(client)
      checkHeader(header, older ? undefined : tables)
      await client.query(`lock table ${await allTables(client)} in access exclusive mode`)
      return tables
    } catch (error) {
      await client.query("rollback")
      if (tries === LOCK_TRIES || (error as { code?: string }).code !== "40P01") throw error
    }
  }
}

/**
 * Drops every table and runs the first steps again, so an older backup's rows go into the tables they came from,
 * and returns those tables.
 */
async function rebuild(client: PoolClient, header: BackupHeader) {
  await client.query(`drop table ${await allTables(client, "migrations")} cascade`)
  await client.query("delete from migrations")
  await runSteps(client, 0, header.migrations)
  const tables = await backupTables(client)
  checkHeader(header, tables)
  return tables
}

/**
 * Replaces every household's rows with the backup's in one transaction, so a backup that doesn't fit or doesn't read
 * to its end changes nothing. Sessions, devices and keys come back as they were, so a restore is also a rollback;
 * live links don't.
 * A backup from before an update comes back in its own layout and is then brought up to date by the steps after it.
 * With `saveIn`, a set-up server's rows are saved there first, under the same locks. `fromSetup` refuses a set-up server
 * under them instead, so a setup that committed just before the restore stays.
 */
export async function restoreBackup(
  pool: Pool,
  file: string,
  { saveIn, fromSetup = false }: { saveIn?: string; fromSetup?: boolean } = {}
): Promise<{ header: BackupHeader; saved?: string }> {
  const lines = gzipLines(file)
  const client = await pool.connect()
  try {
    const header = parseHeader((await lines.next()).value || undefined)
    const older = header.migrations < migrations.length
    let tables = await lockTables(client, header, older)
    await setScope(client, "backup", "on")
    const setUp = Boolean((await client.query("select 1 from setup")).rowCount)
    if (fromSetup && setUp) throw new Error("This server is already set up")
    const saved = saveIn && setUp ? await saveRows(client, saveIn, "before-restore") : undefined
    if (older) tables = await rebuild(client, header)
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
    // The backup may hold a link its user ended since, which would show their location again.
    await client.query("delete from live_links")
    // It may also hold a trash entry its user restored since, whose points the phone would delete for good.
    await client.query("delete from trash")
    for (const { name } of forced) await client.query(`alter table "${name}" force row level security`)
    if (older) await runSteps(client, header.migrations, migrations.length)
    await markVersion(client)
    // After the rows, which bring the backup's ID back, so even the same backup restored twice gets a new one.
    await client.query("update setup set restore_id = gen_random_uuid()")
    await client.query("commit")
    return { header, saved }
  } finally {
    // Ending the connection also rolls back a restore that failed.
    client.release(true)
    await lines.return(undefined)
  }
}
