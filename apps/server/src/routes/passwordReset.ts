/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { browserLabel } from "../accounts/browserLabel.ts"
import { setLoginCookies } from "../http/cookies.ts"
import { failure } from "../errors.ts"
import { inPasswordQueue } from "../http/loginLimits.ts"
import { loginKey } from "../http/schemas.ts"
import { countNetworkAttempt, giveBackNetworkAttempt } from "../http/limits.ts"
import { resetEmail, resetPassword } from "../accounts/passwordResets.ts"

const token = { type: "string", maxLength: 64 }
const gone = () => failure(404, "This reset link doesn't exist, was used or has expired")

export function passwordResetRoutes(app: FastifyInstance, pool: Pool) {
  app.post<{ Body: { token: string } }>(
    "/api/password-reset/email",
    {
      config: { public: true },
      schema: {
        body: { type: "object", required: ["token"], additionalProperties: false, properties: { token } }
      }
    },
    async ({ body, ip }) => {
      await countNetworkAttempt(pool, ip)
      const email = await resetEmail(pool, body.token)
      if (!email) throw gone()
      return { email }
    }
  )

  app.post<{ Body: { token: string; password: string } }>(
    "/api/password-reset",
    {
      config: { public: true },
      schema: {
        body: {
          type: "object",
          required: ["token", "password"],
          additionalProperties: false,
          properties: { token, password: loginKey }
        }
      }
    },
    async ({ body, ip, headers }, reply) => {
      await countNetworkAttempt(pool, ip)
      const email = await resetEmail(pool, body.token)
      if (!email) throw gone()
      const login = await inPasswordQueue(
        () => resetPassword(pool, body.token, body.password, browserLabel(headers["user-agent"])),
        () => giveBackNetworkAttempt(pool, ip)
      )
      if (!login) throw gone()
      setLoginCookies(reply, email, login)
      return reply.code(204).send()
    }
  )
}
