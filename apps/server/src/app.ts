/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { STATUS_CODES } from "node:http"
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify"
import type { Pool } from "pg"
import { findSession, logIn, logOut, SESSION_DAYS, setUp, type User } from "./accounts.ts"

declare module "fastify" {
  interface FastifyContextConfig {
    public?: boolean
  }
  interface FastifyRequest {
    user: User
  }
}

const SESSION_COOKIE = "__Host-session"

const email = { type: "string", format: "email", maxLength: 254 }
const password = { type: "string", minLength: 12, maxLength: 256 }

const failure = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode })

// Don't trim: other apps on the domain can set "\xa0__Host-session", and trimming removes the \xa0.
function readSessionCookie({ headers }: FastifyRequest): string | undefined {
  return headers.cookie?.match(/(?:^|; ?)__Host-session=([^;]*)/)?.[1]
}

function setSessionCookie(reply: FastifyReply, token: string, maxAge = SESSION_DAYS * 24 * 60 * 60) {
  reply.header("set-cookie", `${SESSION_COOKIE}=${token}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Lax`)
}

// SameSite cookies don't stop other apps on the same domain.
function isFromOtherSite({ method, headers }: FastifyRequest): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return false
  if (headers["sec-fetch-site"]) return headers["sec-fetch-site"] !== "same-origin"
  return headers.origin !== undefined && URL.parse(headers.origin)?.host !== headers.host
}

export function buildApp(pool: Pool) {
  // Fastify's request log would write URLs and client addresses.
  const app = Fastify({ logger: false })
  app.decorateRequest("user")

  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    const status = error.statusCode ?? 500
    // Other fields of a PostgreSQL error can hold row values.
    if (status >= 500) console.error(error.stack)
    const detail = status < 500 ? error.message : undefined
    return reply.code(status).type("application/problem+json").send({ title: STATUS_CODES[status], status, detail })
  })
  app.setNotFoundHandler(async () => {
    throw failure(404, "Not found")
  })

  app.addHook("onRequest", async (request, reply) => {
    reply.header("cache-control", "no-store")
    if (isFromOtherSite(request)) throw failure(403, "Requests from other sites are not allowed")
    if (request.routeOptions.config?.public) return

    const token = readSessionCookie(request)
    const session = token ? await findSession(pool, token) : undefined
    if (!token || !session) throw failure(401, "Not logged in")
    request.user = session.user
    if (session.renewed) setSessionCookie(reply, token)
  })

  app.get("/health", { config: { public: true } }, async () => ({ status: "ok" }))

  app.post<{ Body: { name: string; email: string; password: string } }>(
    "/api/setup",
    {
      config: { public: true },
      schema: {
        body: {
          type: "object",
          required: ["name", "email", "password"],
          additionalProperties: false,
          properties: { name: { type: "string", minLength: 1, maxLength: 100, pattern: "^\\P{Cc}*$" }, email, password }
        }
      }
    },
    async ({ body }, reply) => {
      const token = await setUp(pool, body.name, body.email, body.password)
      if (!token) throw failure(409, "This server is already set up")
      setSessionCookie(reply, token)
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
          properties: { email, password: { type: "string", maxLength: password.maxLength } }
        }
      }
    },
    async ({ body }, reply) => {
      const token = await logIn(pool, body.email, body.password)
      if (!token) throw failure(401, "Wrong email or password")
      setSessionCookie(reply, token)
      return reply.code(204).send()
    }
  )

  app.post("/api/logout", async (request, reply) => {
    await logOut(pool, request.user, readSessionCookie(request)!)
    setSessionCookie(reply, "", 0)
    return reply.code(204).send()
  })

  app.get("/api/me", async ({ user: { name, email, role } }) => ({ name, email, role }))

  return app
}
