/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool } from "pg"
import { VERSION } from "../version.ts"
import { isNewer, readNewest, type Release, RELEASE_URL } from "./newestRelease.ts"

/** `checkedAt` is the last check that worked since the start, and `newest` a version newer than this server's. */
export type Updates = { on: boolean; checkedAt: string | null; newest: Release | null }

/** Asks for the newest version unless an admin switched that off. `server.ts` runs it at the start and once a day. */
export class UpdateCheck {
  private readonly pool: Pool
  private readonly url: string
  private last: Omit<Updates, "on"> = { checkedAt: null, newest: null }

  constructor(pool: Pool, url = RELEASE_URL) {
    this.pool = pool
    this.url = url
  }

  /** A failed check is only logged. */
  async run() {
    try {
      if (!(await this.isOn())) return
      const newest = await readNewest(this.url)
      this.last = {
        checkedAt: new Date().toISOString(),
        newest: newest && isNewer(newest.version, VERSION) ? newest : null
      }
    } catch (error) {
      const { message, cause } = error as Error & { cause?: { code?: string } }
      console.error(`Update check failed: ${cause?.code ?? message}`)
    }
  }

  async current(): Promise<Updates> {
    return (await this.isOn()) ? { on: true, ...this.last } : { on: false, checkedAt: null, newest: null }
  }

  /** Switched on, it asks right away. */
  async switchTo(on: boolean) {
    await this.pool.query("update setup set check_updates = $1", [on])
    await this.run()
  }

  /** On before the setup, which creates the row. */
  private async isOn(): Promise<boolean> {
    const { rows } = await this.pool.query<{ on: boolean }>(`select check_updates as "on" from setup`)
    return rows[0]?.on ?? true
  }
}
