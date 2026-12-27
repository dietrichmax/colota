/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { StatsFs } from "node:fs"
import { statfs } from "node:fs/promises"
import { setTimeout } from "node:timers/promises"

const MAX_WAIT_MS = 1000

/** The disk the container runs on, which also holds the compose file's database unless Docker keeps its volumes elsewhere. */
const SERVER_DISK = "/"

type DiskSpace = { used: number; total: number }

type ReadStats = (folder: string) => Promise<StatsFs>

/** The total leaves out what the disk reserves for root, as `df` does, since the server can't write there. */
export function diskSpaceOf({
  frsize,
  blocks,
  bfree,
  bavail
}: Pick<StatsFs, "frsize" | "blocks" | "bfree" | "bavail">): DiskSpace {
  const used = (blocks - bfree) * frsize
  return { used, total: used + bavail * frsize }
}

/**
 * Null when the folder can't be read, its file system names no size or it takes over a second, as a network folder that
 * is offline does. Such a read never ends and holds one of the few threads sign-in needs too, so later ones wait for it.
 */
export function diskSpaceReader(folder: string, read: ReadStats = statfs) {
  let running: Promise<DiskSpace | null> | undefined
  return (): Promise<DiskSpace | null> => {
    running ??= read(folder)
      .then(
        (stats) => (stats.blocks ? diskSpaceOf(stats) : null),
        () => null
      )
      .finally(() => (running = undefined))
    return Promise.race([running, setTimeout(MAX_WAIT_MS, null)])
  }
}

/**
 * The container gives one disk a device number per mount, so size and use tell. Two disks within 1% of each other in both
 * pass for one, whose bar then reads as the other's would.
 */
const alike = (one: DiskSpace, other: DiskSpace) =>
  Math.max(Math.abs(one.total - other.total), Math.abs(one.used - other.used)) <= one.total / 100

/** The server's disk and the one with the backup folder, which is null when it's the same one or can't be read. */
export function disksReader(backupDir: string, read?: ReadStats) {
  const readServer = diskSpaceReader(SERVER_DISK, read)
  const readBackups = diskSpaceReader(backupDir, read)
  return async () => {
    const [server, backups] = await Promise.all([readServer(), readBackups()])
    return { server, backups: server && backups && alike(server, backups) ? null : backups }
  }
}
