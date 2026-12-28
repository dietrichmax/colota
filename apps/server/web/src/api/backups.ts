/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import {
  getJson,
  jsonInit,
  kindOf,
  type PasswordRefusal,
  resultOf,
  sendForDialog,
  sendJson,
  WRONG_PASSWORD
} from "./request.ts"

/**
 * A backup's kind (`scheduled`, `by-hand`, `before-restore`, `before-update` with the version it was made for or one
 * of a later version) and, when only the version that made it or a later one restores it, that version; or why the
 * server can't read it.
 */
export type BackupFile = { name: string; bytes: number; createdAt: string } & (
  { kind: string; restoreWith?: string; updateTo?: string } | { problem: string }
)

/** Every day or every week on `weekday` (0 is Sunday) at `hour` in the server's time zone, or never. */
export type BackupSchedule = { every: "day" | "week" | "off"; weekday: number; hour: number; kept: number }

export type RestoreState = { name: string } & (
  | { state: "running" }
  | { state: "done"; server: string; createdAt: string; saved?: string }
  | { state: "failed"; message: string }
)

/** A backup by hand while it runs or after it failed. */
type BackupState = { startedAt: string } & ({ state: "running" } | { state: "failed"; message: string })

/** Admins only: the backup folder, the schedule, the last backup by hand and restore and the server's own numbers. */
export type Backups = BackupSchedule & {
  dir: string
  timeZone: string
  files: BackupFile[]
  /** Why the folder can't be read, such as a missing mount. */
  problem: string | null
  lastFailure: { at: string; message: string } | null
  backup: BackupState | null
  restore: RestoreState | null
  server: { startedAt: string; memory: number; database: number }
}

export const readBackups = () => getJson<Backups>("/api/backups", (body) => Array.isArray(body?.files))

/** Starts a backup by hand; true when one runs now, this one or one started before. */
export async function startBackup(): Promise<boolean> {
  const res = await sendJson("/api/backups", {})
  return res?.status === 202 || res?.status === 409
}

/** Sets when the scheduled backup runs and how many scheduled backups stay; takes the login key. */
export async function saveSchedule(
  schedule: BackupSchedule,
  loginKey: string
): Promise<{ kind: "ok" } | PasswordRefusal> {
  return resultOf(
    await sendForDialog("/api/backups/schedule", jsonInit({ ...schedule, password: loginKey }, "PUT")),
    WRONG_PASSWORD
  )
}

/** Starts restoring a backup from the folder; takes the login key. */
export async function startRestore(
  name: string,
  loginKey: string
): Promise<{ kind: "ok" } | { kind: "gone" } | { kind: "running" } | PasswordRefusal> {
  const res = await sendForDialog("/api/backups/restore", jsonInit({ name, password: loginKey }))
  return kindOf(res, { 202: "ok", ...WRONG_PASSWORD, 404: "gone", 409: "running" })
}
