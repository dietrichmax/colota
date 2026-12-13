/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { basename, join } from "node:path"
import type { Pool } from "pg"
import { type BackupFile, dropOldScheduled, isScheduled, listBackups } from "./backupList.ts"
import { lastBackupTime, readSchedule } from "./backupSchedule.ts"
import { fileError } from "./fileError.ts"
import { restoreBackup } from "./restoreBackup.ts"
import { writeBackup } from "./writeBackup.ts"

type BackupFailure = { at: string; message: string }

/** A failed scheduled backup is tried again after this long, until the next one is due. */
const RETRY_MS = 60 * 60 * 1000

/** A backup by hand while it runs or after it failed; none after it worked, since the list shows it. */
type BackupState = { startedAt: string } & ({ state: "running" } | { state: "failed"; message: string })

/** `fromSetup` for a restore a server without a setup started, which refuses one that has a setup by then. */
type RestoreState = { name: string; startedAt: string; fromSetup: boolean } & (
  | { state: "running" }
  | { state: "done"; server: string; createdAt: string; saved?: string }
  | { state: "failed"; message: string }
)

/** The scheduled backup and the backups and restores the browser starts, with what became of the last of each. */
export class BackupJobs {
  lastFailure: BackupFailure | undefined
  backup: BackupState | undefined
  restore: RestoreState | undefined
  readonly dir: string
  private readonly pool: Pool
  private newestScheduled: Date | null | undefined
  private tried: { due: number; at: number } | undefined
  private running = false

  constructor(pool: Pool, dir: string) {
    this.pool = pool
    this.dir = dir
  }

  /**
   * Makes the backup the schedule asks for once its time has passed and none was made since, also after a server that
   * was off then starts, and keeps the newest scheduled ones. A failure is tried again an hour later.
   */
  async runScheduled(now = new Date()) {
    // A restore holds every table, so reading the schedule would only time out.
    if (this.running || this.restore?.state === "running") return
    this.running = true
    try {
      await this.backUpIfDue(now)
    } finally {
      this.running = false
    }
  }

  private async backUpIfDue(now: Date) {
    const schedule = await readSchedule(this.pool)
    if (!schedule) return
    if (schedule.every === "off") {
      this.lastFailure = undefined
      return
    }
    const due = lastBackupTime(now, schedule).getTime()
    if (this.tried?.due === due && now.getTime() - this.tried.at < RETRY_MS) return
    this.tried = { due, at: now.getTime() }
    try {
      this.newestScheduled ??= newestScheduled(await listBackups(this.dir), now)
      if (this.newestScheduled && this.newestScheduled.getTime() >= due) return
      await writeBackup(this.pool, this.dir, "scheduled")
      this.newestScheduled = now
      this.lastFailure = undefined
    } catch (error) {
      const { message } = fileError(error, undefined, this.dir)
      this.lastFailure = { at: now.toISOString(), message }
      throw new Error(message)
    }
    await dropOldScheduled(this.dir, schedule.kept).catch((error) => {
      throw new Error(
        `Deleting the old scheduled backups didn't work: ${fileError(error, undefined, this.dir).message}`
      )
    })
  }

  /** Makes a backup by hand in the background; false while one runs. */
  startBackup(): boolean {
    if (this.backup?.state === "running") return false
    const startedAt = new Date().toISOString()
    this.backup = { startedAt, state: "running" }
    writeBackup(this.pool, this.dir, "by-hand").then(
      () => {
        this.backup = undefined
      },
      (error) => {
        const { message } = fileError(error, undefined, this.dir)
        this.backup = { startedAt, state: "failed", message }
      }
    )
    return true
  }

  /**
   * Restores `name` from the folder in the background, saving the current state first, or with `fromSetup` only onto a
   * server without a setup; false while one runs.
   */
  startRestore(name: string, { fromSetup = false } = {}): boolean {
    if (this.restore?.state === "running") return false
    const startedAt = new Date().toISOString()
    const file = join(this.dir, name)
    const started = { name, startedAt, fromSetup }
    this.restore = { ...started, state: "running" }
    restoreBackup(this.pool, file, fromSetup ? { fromSetup } : { saveIn: this.dir }).then(
      ({ header, saved }) => {
        const { server, createdAt } = header
        this.restore = { ...started, state: "done", server, createdAt, saved: saved && basename(saved) }
      },
      (error) => {
        const { message } = fileError(error, file, this.dir)
        this.restore = { ...started, state: "failed", message }
      }
    )
    return true
  }
}

/**
 * The newest scheduled backup this version restores, so one a later version made before going back doesn't stand in
 * for it; one dated after `now`, by a clock that was ahead, would hold off every backup until then.
 */
function newestScheduled(files: BackupFile[], now: Date) {
  const newest = files.find(
    (file) => isScheduled(file) && !("restoreWith" in file) && Date.parse(file.createdAt) <= now.getTime()
  )
  return newest ? new Date(newest.createdAt) : null
}
