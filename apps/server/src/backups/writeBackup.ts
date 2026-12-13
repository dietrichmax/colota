/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createWriteStream } from "node:fs"
import { open, rename, unlink } from "node:fs/promises"
import { join } from "node:path"
import { pipeline } from "node:stream/promises"
import { createGzip } from "node:zlib"
import type { Pool, PoolClient } from "pg"
import { setScope } from "../db/database.ts"
import { migrations } from "../db/migrations.ts"
import { VERSION } from "../version.ts"
import { BACKUP_LOCK, backupTables, FORMAT, schemaHash, type BackupHeader, type BackupKind } from "./backupFile.ts"

/** A block row is up to 4 MiB of hex, so a fetch stays near 32 MiB. */
const FETCH_ROWS = 8

/** Like colota-2026-12-13-031200-123.backup, in UTC, so the names sort by time. */
const backupName = (at: Date) => {
  const iso = at.toISOString()
  return `colota-${iso.slice(0, 10)}-${iso.slice(11, 19).replaceAll(":", "")}-${iso.slice(20, 23)}.backup`
}

async function* backupLines(client: PoolClient, header: BackupHeader) {
  yield `${JSON.stringify(header)}\n`
  for (const { name } of header.tables) {
    await client.query(`declare table_rows no scroll cursor for select row_to_json(t)::text as row from "${name}" t`)
    for (;;) {
      const { rows } = await client.query<{ row: string }>(`fetch ${FETCH_ROWS} from table_rows`)
      if (!rows.length) break
      yield `${rows.map(({ row }) => row).join("\n")}\n`
    }
    await client.query("close table_rows")
  }
}

async function sync(path: string) {
  const handle = await open(path, "r")
  await handle.sync().finally(() => handle.close())
}

/**
 * Writes every row the client sees into a new file in `dir`, under the database's version and the server that last ran
 * on it. The caller sets the `backup` scope and keeps the rows from changing meanwhile, by a snapshot or by locks.
 */
export async function saveRows(client: PoolClient, dir: string, kind: BackupKind): Promise<string> {
  // A database from before `server_version` existed names no server.
  const made = await client.query<{ steps: number; server: string | null }>(
    `select (select coalesce(max(id), 0) from migrations)::int as steps,
       (select to_jsonb(setup) ->> 'server_version' from setup) as server`
  )
  const { steps, server } = made.rows[0]
  if (steps > migrations.length) {
    throw new Error(
      `The database is at version ${steps}, but this server only knows ${migrations.length}. Back up with the server that last ran on it`
    )
  }
  const at = new Date()
  const file = join(dir, backupName(at))
  const partial = `${file}.partial`
  const tables = []
  for (const { name, columns } of await backupTables(client)) {
    const { rows } = await client.query<{ rows: number }>(`select count(*)::int as rows from "${name}"`)
    tables.push({ name, columns, rows: rows[0].rows })
  }
  const header: BackupHeader = {
    colota: "backup",
    format: FORMAT,
    server: server ?? "unknown",
    createdAt: at.toISOString(),
    kind,
    ...(kind === "before-update" && { updateTo: VERSION }),
    migrations: steps,
    schema: schemaHash(steps),
    tables
  }
  try {
    await pipeline(backupLines(client, header), createGzip(), createWriteStream(partial, { flags: "wx", mode: 0o600 }))
    // The file and then its name reach the disk, so a crash never leaves a backup that is cut off.
    await sync(partial)
    await rename(partial, file)
    await sync(dir)
  } catch (error) {
    await unlink(partial).catch(() => {})
    throw error
  }
  return file
}

/** Writes every household's rows from one snapshot into `dir` and returns the file. */
export async function writeBackup(pool: Pool, dir: string, kind: BackupKind): Promise<string> {
  const client = await pool.connect()
  try {
    // Before the snapshot, so a backup that waited for a restore holds what the restore brought back.
    await client.query("set statement_timeout = 0")
    await client.query(`select pg_advisory_lock(${BACKUP_LOCK})`)
    await client.query("begin isolation level repeatable read read only")
    await client.query("set local idle_in_transaction_session_timeout = 0")
    await setScope(client, "backup", "on")
    if (!(await client.query("select 1 from setup")).rowCount) {
      throw new Error("There is nothing to back up before the setup")
    }
    return await saveRows(client, dir, kind)
  } finally {
    // Ending the connection ends its snapshot, lock and timeout.
    client.release(true)
  }
}
