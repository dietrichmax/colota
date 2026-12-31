/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { requireAdmin } from "../accounts/accounts.ts"
import { countSessionRead } from "../http/limits.ts"
import { object } from "../http/schemas.ts"
import type { UpdateCheck } from "../updates/updateCheck.ts"

export function updateRoutes(app: FastifyInstance, pool: Pool, updates: UpdateCheck) {
  app.get("/api/updates", async ({ user }) => {
    requireAdmin(user)
    await countSessionRead(pool, user.id)
    return updates.current()
  })

  app.put<{ Body: { on: boolean } }>(
    "/api/updates",
    { schema: { body: object({ on: { type: "boolean" } }) } },
    async ({ user, body }, reply) => {
      requireAdmin(user)
      await countSessionRead(pool, user.id)
      await updates.switchTo(body.on)
      return reply.code(204).send()
    }
  )
}
