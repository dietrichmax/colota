/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool, PoolClient } from "pg"

export const BACKUP_EVERY = ["day", "week", "off"] as const

/**
 * When the scheduled backup runs, every day or every week on `weekday` (0 is Sunday) at `hour` in the server's time
 * zone (`TZ`), or never, and how many scheduled backups stay.
 */
export type BackupSchedule = { every: (typeof BACKUP_EVERY)[number]; weekday: number; hour: number; kept: number }

/** Null before the setup, which creates the row with the defaults. */
export async function readSchedule(db: Pool | PoolClient): Promise<BackupSchedule | null> {
  const { rows } = await db.query<BackupSchedule>(
    "select backup_every as every, backup_weekday as weekday, backup_hour as hour, backups_kept as kept from setup"
  )
  return rows[0] ?? null
}

export async function storeSchedule(pool: Pool, { every, weekday, hour, kept }: BackupSchedule) {
  await pool.query("update setup set backup_every = $1, backup_weekday = $2, backup_hour = $3, backups_kept = $4", [
    every,
    weekday,
    hour,
    kept
  ])
}

/** The latest time at or before `now` that the schedule asks for a backup, in the server's time zone. */
export function lastBackupTime(now: Date, { every, weekday, hour }: BackupSchedule) {
  const weekly = every === "week"
  const back = weekly ? (now.getDay() - weekday + 7) % 7 : 0
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, hour)
  return at > now ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - back - (weekly ? 7 : 1), hour) : at
}
