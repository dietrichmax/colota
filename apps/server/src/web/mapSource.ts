/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool } from "pg"
import type { BackupJobs } from "../backups/backupJobs.ts"

/** The street map an admin set for everyone on the server; null stands for maps.mxd.codes. */
export type MapSource = { style: string; dark: string | null; attribution: string }

async function readMapSource(pool: Pool): Promise<MapSource | null> {
  const { rows } = await pool.query<MapSource>(
    "select map_style as style, map_style_dark as dark, map_attribution as attribution from setup"
  )
  return rows[0]?.style ? rows[0] : null
}

/**
 * The stored source, read once and again after each restore, which brings back another `setup`. Every page
 * load asks for it, and a running restore holds `setup`, so meanwhile the page keeps the source from before.
 */
export class MapSources {
  private readonly pool: Pool
  private readonly jobs: BackupJobs
  private read: { source: Promise<MapSource | null>; after: BackupJobs["restore"] } | undefined

  constructor(pool: Pool, jobs: BackupJobs) {
    this.pool = pool
    this.jobs = jobs
  }

  current(): Promise<MapSource | null> {
    const { restore } = this.jobs
    if (!this.read || (this.read.after !== restore && restore?.state !== "running")) {
      const read = { source: readMapSource(this.pool), after: restore }
      // The next request reads again.
      read.source.catch(() => {
        if (this.read === read) this.read = undefined
      })
      this.read = read
    }
    return this.read.source
  }

  async store(source: MapSource | null) {
    await this.pool.query("update setup set map_style = $1, map_style_dark = $2, map_attribution = $3", [
      source?.style ?? null,
      source?.dark ?? null,
      source?.attribution ?? null
    ])
    this.read = { source: Promise.resolve(source), after: this.jobs.restore }
  }
}
