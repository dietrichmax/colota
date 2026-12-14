/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { changeLogin, renameUser } from "../accounts/accountChanges.ts"
import { checkPassword, logIn, logOut } from "../accounts/accounts.ts"
import { browserLabel } from "../accounts/browserLabel.ts"
import { hashPassword } from "../accounts/passwords.ts"
import { readCookie, SESSION_COOKIE, setCookie, setLoginCookies } from "../http/cookies.ts"
import { failure } from "../errors.ts"
import { countSessionRead } from "../http/limits.ts"
import { withLoginLimits } from "../http/loginLimits.ts"
import { bytes, email, loginKey, name } from "../http/schemas.ts"
import { emailChangedMail, type Mailer, sendLater } from "../mail/mail.ts"
import { VERSION } from "../version.ts"
import { readWrappedKey } from "../accounts/wrappedKey.ts"

export function accountRoutes(app: FastifyInstance, pool: Pool, mailer: Mailer | undefined, url: string | undefined) {
  const sendsMail = mailer !== undefined

  app.post<{ Body: { email: string; password: string } }>(
    "/api/login",
    {
      config: { public: true },
      schema: {
        body: {
          type: "object",
          required: ["email", "password"],
          additionalProperties: false,
          properties: { email, password: loginKey }
        }
      }
    },
    async (request, reply) => {
      const { body } = request
      const login = await withLoginLimits(pool, request, body.email, (known) =>
        logIn(pool, body.email, body.password, browserLabel(request.headers["user-agent"]), known)
      )
      if (!login) throw failure(401, "Wrong email or password")
      setLoginCookies(reply, body.email, login)
      return reply.code(204).send()
    }
  )

  app.post("/api/logout", async (request, reply) => {
    await logOut(pool, request.user, readCookie(request, SESSION_COOKIE)!)
    setCookie(reply, SESSION_COOKIE, "", 0)
    return reply.code(204).send()
  })

  // Signed-in people may see the version; GET /api/setup stops telling it after setup.
  app.get("/api/me", async ({ user: { name, email, role } }) => ({ name, email, role, version: VERSION, sendsMail }))

  app.patch<{ Body: { name: string } }>(
    "/api/me",
    {
      schema: { body: { type: "object", required: ["name"], additionalProperties: false, properties: { name } } }
    },
    async ({ user, body }, reply) => {
      await countSessionRead(pool, user.id)
      await renameUser(pool, user, body.name)
      return reply.code(204).send()
    }
  )

  app.post<{ Body: { password: string; email: string; newPassword: string; wrappedKey: string | null } }>(
    "/api/me/login",
    {
      schema: {
        body: {
          type: "object",
          required: ["password", "email", "newPassword", "wrappedKey"],
          additionalProperties: false,
          properties: {
            password: loginKey,
            email,
            newPassword: loginKey,
            wrappedKey: { ...bytes(60), type: ["string", "null"] }
          }
        }
      }
    },
    async (request, reply) => {
      const { user, body } = request
      const email = body.email.toLowerCase()
      const checked = await withLoginLimits(pool, request, user.email, async () => {
        const hash = await checkPassword(pool, user, body.password)
        return hash && { hash, next: await hashPassword(body.newPassword) }
      })
      if (!checked) throw failure(403, "Wrong password")
      const login = await changeLogin(
        pool,
        user,
        checked.hash,
        {
          email,
          passwordHash: checked.next,
          wrappedKey: body.wrappedKey === null ? null : Buffer.from(body.wrappedKey, "base64")
        },
        browserLabel(request.headers["user-agent"])
      )
      if (email !== user.email) sendLater(mailer, emailChangedMail(user.email, email, new Date(), url))
      setLoginCookies(reply, email, login)
      return reply.code(204).send()
    }
  )

  app.post<{ Body: { password: string } }>(
    "/api/account/wrapped-key",
    {
      schema: {
        body: {
          type: "object",
          required: ["password"],
          additionalProperties: false,
          properties: { password: loginKey }
        }
      }
    },
    async (request) => {
      const { user, body } = request
      // Whoever holds the wrapped key can guess the password offline, so a session alone doesn't get it.
      if (!(await withLoginLimits(pool, request, user.email, () => checkPassword(pool, user, body.password)))) {
        throw failure(403, "Wrong password")
      }
      const wrapped = await readWrappedKey(pool, user)
      if (!wrapped) throw failure(404, "The phone hasn't stored a wrapped key for this account yet")
      return wrapped
    }
  )
}
