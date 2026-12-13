/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createHash, timingSafeEqual } from "node:crypto"
import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { checkPassword, isSetUp, logIn, logOut, setUp } from "../accounts/accounts.ts"
import { browserLabel } from "../accounts/browserLabel.ts"
import { readCookie, SESSION_COOKIE, setCookie, setLoginCookies } from "../http/cookies.ts"
import { failure } from "../errors.ts"
import { countNetworkAttempt, giveBackNetworkAttempt } from "../http/limits.ts"
import { inPasswordQueue, withLoginLimits } from "../http/loginLimits.ts"
import { email, loginKey, name } from "../http/schemas.ts"
import { SETUP_TOKEN_MAX } from "../settings.ts"
import { VERSION } from "../version.ts"
import { readWrappedKey } from "../accounts/wrappedKey.ts"

function sameSecret(a: string, b: string): boolean {
  const [hashA, hashB] = [a, b].map((value) => createHash("sha256").update(value).digest())
  return timingSafeEqual(hashA, hashB)
}

export function accountRoutes(app: FastifyInstance, pool: Pool, setupToken: string | undefined, sendsMail: boolean) {
  let setUpSeen = false
  app.get("/api/setup", { config: { public: true } }, async () => {
    setUpSeen ||= await isSetUp(pool)
    if (setUpSeen) return { needed: false, needsToken: false }
    return { needed: true, needsToken: Boolean(setupToken), version: VERSION }
  })

  app.post<{ Body: { name: string; email: string; password: string; token?: string } }>(
    "/api/setup",
    {
      config: { public: true },
      schema: {
        body: {
          type: "object",
          required: ["name", "email", "password"],
          additionalProperties: false,
          properties: {
            name,
            email,
            password: loginKey,
            token: { type: "string", maxLength: SETUP_TOKEN_MAX }
          }
        }
      }
    },
    async ({ body, ip, headers }, reply) => {
      await countNetworkAttempt(pool, ip)
      if (setupToken && !sameSecret(body.token ?? "", setupToken)) throw failure(403, "Wrong setup token")
      const login = await inPasswordQueue(
        () => setUp(pool, body.name, body.email, body.password, browserLabel(headers["user-agent"])),
        () => giveBackNetworkAttempt(pool, ip)
      )
      if (!login) throw failure(409, "This server is already set up")
      setLoginCookies(reply, body.email, login)
      return reply.code(204).send()
    }
  )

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
