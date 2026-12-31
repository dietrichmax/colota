/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { BackupFile, Backups, BackupSchedule, RestoreState } from "../../../api/backups.ts"
import { dayOf } from "../../../utils/dates.ts"

const KINDS: Record<string, string | undefined> = {
  scheduled: "scheduled",
  "by-hand": "by hand",
  "before-restore": "before a restore"
}

/** By `Date.getDay()`, which starts on Sunday. */
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

export const whenText = (at: string) =>
  new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })

/** "Today", "Yesterday" or the date, then the time, by the browser's dates. */
export function fileWhenText(at: string, now = Date.now()): string {
  const when = new Date(at)
  const today = new Date(now)
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  const day = [today, yesterday].findIndex((date) => date.toDateString() === when.toDateString())
  return `${["Today", "Yesterday"][day] ?? dayOf(at)}, ${when.toLocaleTimeString(undefined, { timeStyle: "short" })}`
}

/** `fileWhenText` for a value beside its name, so "today" in lower case. */
export const rowWhenText = (at: string, now?: number) =>
  fileWhenText(at, now).replace(/^(Today|Yesterday)/, (day) => day.toLowerCase())

/** The newest backup that the server can read. */
export const newestBackup = (files: BackupFile[]) => files.find((file) => "kind" in file)

export const hourText = (hour: number) => `${String(hour).padStart(2, "0")}:00`

/** How far back `kept` scheduled backups reach, like "2 weeks" or "about 4 months". */
export function spanText({ every, kept }: Pick<BackupSchedule, "every" | "kept">): string {
  const days = kept * (every === "week" ? 7 : 1)
  const [count, unit] =
    days < 14
      ? [days, "day"]
      : days < 28
        ? [days / 7, "week"]
        : days < 360
          ? [days / 30.44, "month"]
          : [days / 365.25, "year"]
  const whole = Math.round(count)
  return `${whole === count ? "" : "about "}${whole} ${unit}${whole === 1 ? "" : "s"}`
}

/** When the scheduled backup runs, with the server's time zone only where the browser is in another one, and what stays. */
export function scheduleText(backups: Backups, browserZone: string): { label: string; value: string } {
  const { every, weekday, hour, timeZone, kept, dir } = backups
  if (every === "off") return { label: "Scheduled backups are off", value: `Folder ${dir}` }
  const day = every === "week" ? WEEKDAYS[weekday] : "day"
  const zone = timeZone === browserZone ? "" : ` ${timeZone}`
  return {
    label: `Every ${day} at ${hourText(hour)}${zone}`,
    value: `the last ${kept === 1 ? "one is" : `${kept} are`} kept, in ${dir}`
  }
}

/** The kind with the version of an update, one a later version made as it is or why the server can't read it. */
export function kindText(file: BackupFile): string {
  if (!("kind" in file)) return file.problem
  if (file.kind === "before-update" && file.updateTo) return `before the update to ${file.updateTo}`
  return KINDS[file.kind] ?? file.kind
}

export function restoreText(restore: RestoreState): string {
  switch (restore.state) {
    case "running":
      return `Restoring ${restore.name}. Requests to the server wait or fail until it's done.`
    case "done": {
      const saved = restore.saved ? ` The state before it is saved as ${restore.saved}.` : ""
      return `Restored the backup Colota Server ${restore.server} made on ${whenText(restore.createdAt)}.${saved}`
    }
    case "failed":
      return `Restoring ${restore.name} didn't work, so nothing changed: ${restore.message}`
  }
}

/** After a restore from the setup, with the backup's date when this page started it. */
export const restoredText = (createdAt?: string) =>
  `This server now holds the backup${createdAt ? ` from ${whenText(createdAt)}` : ""}. Sign in with your account from the old server.`
