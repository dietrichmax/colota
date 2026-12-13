/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { countSessionRead } from "../http/limits.ts"
import { readStorage } from "../history/storage.ts"

export function storageRoutes(app: FastifyInstance, pool: Pool, userLimit: number | undefined) {
  app.get("/api/storage", async ({ user }) => {
    await countSessionRead(pool, user.id)
    return readStorage(pool, user, userLimit)
  })
}
