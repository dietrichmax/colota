/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { readdir, stat, unlink } from "node:fs/promises"
import { join } from "node:path"
import { readHeader, restorable } from "./backupFile.ts"
import { fileError } from "./fileError.ts"

/** What the folder shows of a backup, its kind or why the server can't read it; the header's row counts stay out. */
export type BackupFile = {
  name: string
  bytes: number
  /** From the header, else the file's time. */
  createdAt: string
} & (
  | {
      kind: string
      /** The version that made it, set when this one doesn't know its database layout and only that or a later one restores it. */
      restoreWith?: string
      /** The version a backup before an update was made for. */
      updateTo?: string
    }
  | { problem: string }
)

export const isScheduled = (file: BackupFile) => "kind" in file && file.kind === "scheduled"

/** Every `.backup` file in `dir`, newest first; one deleted while the list is read is left out. */
export async function listBackups(dir: string): Promise<BackupFile[]> {
  const names = (await readdir(dir)).filter((name) => name.endsWith(".backup"))
  const files = await Promise.all(names.map((name) => describeFile(dir, name)))
  return files.filter((file) => file !== null).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

async function describeFile(dir: string, name: string): Promise<BackupFile | null> {
  const path = join(dir, name)
  let file
  try {
    file = await stat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
  try {
    const header = await readHeader(path)
    const { createdAt, kind, server, updateTo } = header
    return {
      name,
      bytes: file.size,
      createdAt,
      kind,
      ...(!restorable(header) && { restoreWith: server }),
      ...(typeof updateTo === "string" && { updateTo })
    }
  } catch (error) {
    return { name, bytes: file.size, createdAt: file.mtime.toISOString(), problem: fileError(error, path, dir).message }
  }
}

/** Deletes the scheduled backups after the newest `keep`; the others stay until someone deletes them. */
export async function dropOldScheduled(dir: string, keep: number) {
  const scheduled = (await listBackups(dir)).filter(isScheduled)
  for (const { name } of scheduled.slice(keep)) await unlink(join(dir, name))
}

/** The folder's backups, or why it can't be read, such as a missing mount. */
export function readFolder(dir: string): Promise<{ files: BackupFile[]; problem: string | null }> {
  return listBackups(dir).then(
    (files) => ({ files, problem: null }),
    (error) => ({ files: [], problem: fileError(error, undefined, dir).message })
  )
}

/** The folder's own name for a backup this version restores, never the asker's, so only that goes into a path. */
export async function restorableName(dir: string, name: string): Promise<string | undefined> {
  const files = await listBackups(dir).catch(() => [])
  return files.find((file) => file.name === name && "kind" in file && !file.restoreWith)?.name
}
