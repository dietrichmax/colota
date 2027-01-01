/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { listUsers, requireAdmin } from "../accounts/accounts.ts"
import { failure } from "../errors.ts"
import { readCookie, SESSION_COOKIE } from "../http/cookies.ts"
import { idParams } from "../http/schemas.ts"
import { countSessionRead } from "../http/limits.ts"
import { createReset } from "../accounts/passwordResets.ts"

export function userRoutes(app: FastifyInstance, pool: Pool) {
  app.get("/api/users", async ({ user }) => {
    requireAdmin(user)
    await countSessionRead(pool, user.id)
    return listUsers(pool, user)
  })

  app.post<{ Params: { id: string } }>(
    "/api/users/:id/password-reset",
    { schema: { params: idParams } },
    async (request, reply) => {
      const { user, params } = request
      requireAdmin(user)
      await countSessionRead(pool, user.id)
      const reset = await createReset(pool, user, readCookie(request, SESSION_COOKIE)!, params.id)
      if (!reset) throw failure(404, "Not found")
      return reply.code(201).send(reset)
    }
  )
}
