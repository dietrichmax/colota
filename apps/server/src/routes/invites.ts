/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { requireAdmin } from "../accounts/accounts.ts"
import { browserLabel } from "../accounts/browserLabel.ts"
import { setLoginCookies } from "../http/cookies.ts"
import { failure } from "../errors.ts"
import { acceptInvite, cancelInvite, createInvite, isOpenInvite, listInvites } from "../accounts/invites.ts"
import { countNetworkAttempt, giveBackNetworkAttempt } from "../http/limits.ts"
import { inPasswordQueue } from "../http/loginLimits.ts"
import { email, idParams, loginKey, linkToken, name, object } from "../http/schemas.ts"

const gone = () => failure(404, "This invite doesn't exist or has expired")

export function inviteRoutes(app: FastifyInstance, pool: Pool) {
  app.post("/api/invites", async ({ user }, reply) => {
    requireAdmin(user)
    return reply.code(201).send(await createInvite(pool, user))
  })

  app.get("/api/invites", async ({ user }) => {
    requireAdmin(user)
    return listInvites(pool, user)
  })

  app.delete<{ Params: { id: string } }>(
    "/api/invites/:id",
    { schema: { params: idParams } },
    async ({ user, params }, reply) => {
      requireAdmin(user)
      if (!(await cancelInvite(pool, user, params.id))) throw failure(404, "Not found")
      return reply.code(204).send()
    }
  )

  app.post<{ Body: { token: string } }>(
    "/api/invites/check",
    { config: { public: true }, schema: { body: object({ token: linkToken }) } },
    async ({ body, ip }, reply) => {
      await countNetworkAttempt(pool, ip)
      if (!(await isOpenInvite(pool, body.token))) throw gone()
      return reply.code(204).send()
    }
  )

  app.post<{ Body: { token: string; name: string; email: string; password: string } }>(
    "/api/invites/accept",
    {
      config: { public: true },
      schema: { body: object({ token: linkToken, name, email, password: loginKey }) }
    },
    async ({ body, ip, headers }, reply) => {
      await countNetworkAttempt(pool, ip)
      if (!(await isOpenInvite(pool, body.token))) throw gone()
      const login = await inPasswordQueue(
        () => acceptInvite(pool, body.token, body.name, body.email, body.password, browserLabel(headers["user-agent"])),
        () => giveBackNetworkAttempt(pool, ip)
      )
      if (!login) throw gone()
      setLoginCookies(reply, body.email, login)
      return reply.code(204).send()
    }
  )
}
