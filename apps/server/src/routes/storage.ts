/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { countSessionRead } from "../http/limits.ts"
import { disksReader } from "../history/diskSpace.ts"
import { readStorage } from "../history/storage.ts"

/** `disks` is for admins only. PostgreSQL can't tell how full its disk is, so a database on another one stays out. */
export function storageRoutes(app: FastifyInstance, pool: Pool, userLimit: number | undefined, backupDir: string) {
  const readDisks = disksReader(backupDir)
  app.get("/api/storage", async ({ user }) => {
    await countSessionRead(pool, user.id)
    const storage = await readStorage(pool, user, userLimit)
    return { ...storage, disks: user.role === "admin" ? await readDisks() : null }
  })
}
