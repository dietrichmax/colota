/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import { createGunzip } from "node:zlib"
import type { PoolClient } from "pg"
import { migrations } from "../db/migrations.ts"

export const FORMAT = 1
/** Both a backup and a restore hold it, so neither runs while the other does. */
export const BACKUP_LOCK = "hashtext('colota backups')"

type BackupTable = { name: string; columns: string[] }

/** Why this version makes a backup, which decides whether the scheduled ones' turnover deletes it. */
export type BackupKind = "scheduled" | "by-hand" | "before-restore" | "before-update"

/** The first line of a backup: what made it and how many rows of each table follow, in that order. */
export type BackupHeader = {
  colota: "backup"
  format: number
  server: string
  createdAt: string
  /** A `BackupKind`, or one a later version made, which this one restores alike and never deletes. */
  kind: string
  /** The version a `before-update` backup was made for, while `server` is the one that ran on the database until then. */
  updateTo?: string
  /** How many migration steps made it, so a later server can tell which of its own steps the backup lacks. */
  migrations: number
  /** The hash of those steps' SQL. */
  schema: string
  tables: (BackupTable & { rows: number })[]
}

/** The hash of the first `steps` migrations' SQL, which names the layout of a database at that version. */
export const schemaHash = (steps: number) =>
  createHash("sha256").update(migrations.slice(0, steps).join("\0")).digest("hex")

/** Made by this server's first steps, so it restores here: as it is, or brought up to date by the steps after them. */
export const restorable = (header: BackupHeader) => header.schema === schemaHash(header.migrations)

/**
 * The tables a backup holds, each after the tables it references, without the login attempts, which are unlogged,
 * the migrations, which the header names, and the photos lists, so no Immich API key leaves the server it was stored
 * on. `forced` says whether row-level security applies to the owner.
 */
export async function backupTables(client: PoolClient): Promise<(BackupTable & { forced: boolean })[]> {
  const { rows } = await client.query<BackupTable & { forced: boolean; parents: string[] }>(
    `select c.relname as name, c.relforcerowsecurity as forced,
       array(select attname::text from pg_attribute
         where attrelid = c.oid and attnum > 0 and not attisdropped order by attnum) as columns,
       array(select distinct p.relname::text from pg_constraint f join pg_class p on p.oid = f.confrelid
         where f.conrelid = c.oid and f.contype = 'f' and f.confrelid <> c.oid) as parents
     from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relpersistence = 'p'
       and c.relname not in ('migrations', 'photos')
     order by c.relname`
  )
  const ordered: (BackupTable & { forced: boolean })[] = []
  const placed = new Set<string>()
  while (ordered.length < rows.length) {
    const ready = rows.filter((table) => !placed.has(table.name) && table.parents.every((name) => placed.has(name)))
    if (!ready.length) throw new Error("The tables reference each other in a circle")
    for (const { name, columns, forced } of ready) {
      placed.add(name)
      ordered.push({ name, columns, forced })
    }
  }
  return ordered
}

export const cutOff = () => new Error("The backup is cut off or damaged")

/** The longest line a backup holds is a block of 2 MiB as hex. A file without line ends would else fill the memory. */
const MAX_LINE = 64 * 1024 * 1024

/** The lines of a gzipped file without their ends. A cut or damaged file throws, also after the lines it read. */
export async function* gzipLines(file: string): AsyncGenerator<string> {
  const input = createReadStream(file)
  const text = createGunzip()
  input.on("error", (error) => text.destroy(error))
  input.pipe(text).setEncoding("utf8")
  // A row can be megabytes long, so its pieces are joined once instead of at every chunk.
  let pieces: string[] = []
  let waiting = 0
  try {
    for await (const chunk of text as AsyncIterable<string>) {
      let start = 0
      for (let end = chunk.indexOf("\n"); end !== -1; end = chunk.indexOf("\n", start)) {
        pieces.push(chunk.slice(start, end))
        yield pieces.join("")
        pieces = []
        waiting = 0
        start = end + 1
      }
      if (start < chunk.length) pieces.push(chunk.slice(start))
      waiting += chunk.length - start
      if (waiting > MAX_LINE) throw cutOff()
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code?.startsWith("Z_")) throw cutOff()
    throw error
  } finally {
    input.destroy()
    text.destroy()
  }
  if (pieces.length) yield pieces.join("")
}

/** The header of the first line, or throws when the file is no backup. */
export function parseHeader(line: string | undefined): BackupHeader {
  let header: Partial<BackupHeader> | undefined
  try {
    header = line ? JSON.parse(line) : undefined
  } catch {}
  const counted = (table: { rows?: unknown }) => Number.isSafeInteger(table?.rows) && (table.rows as number) >= 0
  const kind = typeof header?.kind === "string" && header.kind !== ""
  if (header?.colota !== "backup" || !kind || !Array.isArray(header.tables) || !header.tables.every(counted)) {
    throw new Error("This file is not a Colota Server backup")
  }
  if (header.format !== FORMAT) throw new Error(`This backup has format ${header.format}, this server reads ${FORMAT}`)
  if (!Number.isSafeInteger(header.migrations) || header.migrations! < 1) {
    throw new Error("This file is not a Colota Server backup")
  }
  return header as BackupHeader
}

export async function readHeader(file: string): Promise<BackupHeader> {
  const lines = gzipLines(file)
  try {
    return parseHeader((await lines.next()).value || undefined)
  } finally {
    await lines.return(undefined)
  }
}

/** Throws unless the backup is `restorable` and, when given, `tables` are the tables and columns it was made from. */
export function checkHeader(header: BackupHeader, tables?: BackupTable[]) {
  const layout = (list: BackupTable[]) => JSON.stringify(list.map(({ name, columns }) => ({ name, columns })))
  if (!restorable(header) || (tables && layout(header.tables) !== layout(tables))) {
    throw new Error(
      `This backup was made by Colota Server ${header.server} with a database layout this version doesn't know, so only that version or a later one can restore it`
    )
  }
}
