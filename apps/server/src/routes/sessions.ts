/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { failure } from "../errors.ts"
import { readCookie, SESSION_COOKIE } from "../http/cookies.ts"
import { idParams } from "../http/schemas.ts"
import { countSessionRead } from "../http/limits.ts"
import { endSession, listSessions } from "../accounts/sessions.ts"

/** The browsers signed in to the user's own account, each of which can unlock the history with the password. */
export function sessionRoutes(app: FastifyInstance, pool: Pool) {
  app.get("/api/sessions", async (request) => {
    await countSessionRead(pool, request.user.id)
    return listSessions(pool, request.user, readCookie(request, SESSION_COOKIE)!)
  })

  app.delete<{ Params: { id: string } }>(
    "/api/sessions/:id",
    { schema: { params: idParams } },
    async ({ user, params }, reply) => {
      await countSessionRead(pool, user.id)
      if (!(await endSession(pool, user, params.id))) throw failure(404, "Not found")
      return reply.code(204).send()
    }
  )
}
