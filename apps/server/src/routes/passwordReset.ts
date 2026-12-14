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
import { email, loginKey } from "../http/schemas.ts"
import { countNetworkAttempt, countResetMail, giveBackNetworkAttempt } from "../http/limits.ts"
import { createResetByEmail, resetEmail, resetPassword } from "../accounts/passwordResets.ts"
import { type Mailer, resetMail, sendLater } from "../mail/mail.ts"

const token = { type: "string", maxLength: 64 }
const gone = () => failure(404, "This reset link doesn't exist, was used or has expired")

export function passwordResetRoutes(
  app: FastifyInstance,
  pool: Pool,
  mailer: Mailer | undefined,
  url: string | undefined
) {
  // The same answer, at the same time, whether an account uses the email or not.
  app.post<{ Body: { email: string } }>(
    "/api/password-reset/request",
    {
      config: { public: true },
      schema: { body: { type: "object", required: ["email"], additionalProperties: false, properties: { email } } }
    },
    async ({ body, ip }, reply) => {
      await countNetworkAttempt(pool, ip)
      // The link needs COLOTA_URL: one made from the Host header could send the token to another site.
      if (!mailer || !url) throw failure(404, "This server sends no mail")
      await countResetMail(pool, body.email)
      createResetByEmail(pool, body.email)
        .then((reset) => reset && sendLater(mailer, resetMail(body.email.toLowerCase(), url, reset.token)))
        .catch((error: { code?: string }) => console.error(`Reset link not created: ${error.code ?? "error"}`))
      return reply.code(204).send()
    }
  )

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
