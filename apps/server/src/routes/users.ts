/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { checkPassword, listUsers, requireAdmin } from "../accounts/accounts.ts"
import { failure } from "../errors.ts"
import { withLoginLimits } from "../http/loginLimits.ts"
import { idParams, loginKey } from "../http/schemas.ts"
import { countSessionRead } from "../http/limits.ts"
import { createReset } from "../accounts/passwordResets.ts"

export function userRoutes(app: FastifyInstance, pool: Pool) {
  app.get("/api/users", async ({ user }) => {
    requireAdmin(user)
    await countSessionRead(pool, user.id)
    return listUsers(pool, user)
  })

  app.post<{ Params: { id: string }; Body: { password: string } }>(
    "/api/users/:id/password-reset",
    {
      schema: {
        params: idParams,
        body: {
          type: "object",
          required: ["password"],
          additionalProperties: false,
          properties: { password: loginKey }
        }
      }
    },
    async (request, reply) => {
      const { user, body, params } = request
      requireAdmin(user)
      // The link takes over the account, so a stolen session alone must not create one.
      const checked = await withLoginLimits(pool, request, user.email, () => checkPassword(pool, user, body.password))
      if (!checked) throw failure(403, "Wrong password")
      const reset = await createReset(pool, user, checked, params.id)
      if (reset === "password changed") throw failure(409, "The password changed meanwhile")
      if (!reset) throw failure(404, "Not found")
      return reply.code(201).send(reset)
    }
  )
}
