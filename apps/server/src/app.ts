/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createHash, timingSafeEqual } from "node:crypto"
import { STATUS_CODES } from "node:http"
import { isIP } from "node:net"
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify"
import type { Pool } from "pg"
import {
  BROWSER_DAYS,
  checkPassword,
  findSession,
  isKnownBrowser,
  logIn,
  type Login,
  logOut,
  SESSION_DAYS,
  setUp,
  type User
} from "./accounts.ts"
import { deleteDays, storeBatch } from "./blocks.ts"
import { createPairing, type Device, findDevice, listDevices, pair, removeDevice } from "./devices.ts"
import { type Failure, failure } from "./errors.ts"
import { allowReading, readAccount, readDays } from "./history.ts"
import { readCard, registerAccount } from "./keys.ts"
import { switchPhone } from "./switch.ts"
import { acceptInvite, cancelInvite, createInvite, isOpenInvite, listInvites } from "./invites.ts"
import {
  countAccountAttempt,
  countBrowserAttempt,
  countNetworkAttempt,
  countRead,
  countUpload,
  giveBackBrowserAttempt,
  giveBackNetworkAttempt,
  loginSucceeded
} from "./limits.ts"
import { createQueue } from "./queue.ts"

declare module "fastify" {
  interface FastifyContextConfig {
    public?: boolean
    /** Needs a device token instead of a login. */
    device?: boolean
  }
  interface FastifyRequest {
    user: User
    device: Device
  }
}

const SESSION_COOKIE = "__Host-session"

const name = { type: "string", minLength: 1, maxLength: 100, pattern: "^\\P{Cc}*$" }
const email = { type: "string", format: "email", maxLength: 254 }
const password = { type: "string", minLength: 12, maxLength: 256 }
const SETUP_TOKEN_MAX = 256

// For everything that hashes a password. Two at once leave Node's four threads room for other work,
// such as new database connections.
const passwordQueue = createQueue(2, 20)

// Don't trim: other apps on the domain can set "\xa0__Host-session", and trimming removes the \xa0.
function readCookie({ headers }: FastifyRequest, name: string): string | undefined {
  return headers.cookie?.match(new RegExp(`(?:^|; ?)${name}=([^;]*)`))?.[1]
}

function setCookie(reply: FastifyReply, name: string, value: string, days: number) {
  const maxAge = days * 24 * 60 * 60
  reply.header("set-cookie", `${name}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Lax`)
}

// One for each account, so people who share a browser don't replace each other's cookie.
const browserCookie = (email: string) =>
  `__Host-browser-${createHash("sha256").update(email.toLowerCase()).digest("hex").slice(0, 16)}`

function setLoginCookies(reply: FastifyReply, email: string, { session, browser }: Login) {
  setCookie(reply, SESSION_COOKIE, session, SESSION_DAYS)
  setCookie(reply, browserCookie(email), browser, BROWSER_DAYS)
}

function requireAdmin(user: User) {
  if (user.role !== "admin") throw failure(403, "Only admins can do this")
}

// SameSite cookies don't stop other apps on the same domain.
function isFromOtherSite({ method, headers }: FastifyRequest): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return false
  if (headers["sec-fetch-site"]) return headers["sec-fetch-site"] !== "same-origin"
  return headers.origin !== undefined && URL.parse(headers.origin)?.host !== headers.host
}

function sameSecret(a: string, b: string): boolean {
  const [hashA, hashB] = [a, b].map((value) => createHash("sha256").update(value).digest())
  return timingSafeEqual(hashA, hashB)
}

function checkProxies(trustProxy: string) {
  for (const entry of trustProxy.split(",").map((value) => value.trim())) {
    // Fastify would read 1 as 0.0.0.1 and 10.1 as 10.0.0.1.
    if (!isIP(entry.split("/")[0]) && !["loopback", "linklocal", "uniquelocal"].includes(entry)) {
      throw new Error(`TRUST_PROXY needs full addresses, ranges, loopback, linklocal or uniquelocal, not "${entry}"`)
    }
  }
}

type Settings = {
  /** Addresses or ranges of the reverse proxies, separated by commas. */
  TRUST_PROXY?: string
  COLOTA_SETUP_TOKEN?: string
  /** Most a user may store, blocks and key copies together. No limit when unset. */
  COLOTA_USER_STORAGE_MB?: string
}

export function buildApp(pool: Pool, { TRUST_PROXY, COLOTA_SETUP_TOKEN, COLOTA_USER_STORAGE_MB }: Settings = {}) {
  if (TRUST_PROXY) checkProxies(TRUST_PROXY)
  if (COLOTA_USER_STORAGE_MB && !/^[1-9][0-9]{0,6}$/.test(COLOTA_USER_STORAGE_MB)) {
    throw new Error("COLOTA_USER_STORAGE_MB needs a whole number of megabytes")
  }
  const userLimit = COLOTA_USER_STORAGE_MB ? Number(COLOTA_USER_STORAGE_MB) * 1024 * 1024 : undefined
  if (COLOTA_SETUP_TOKEN && COLOTA_SETUP_TOKEN.length > SETUP_TOKEN_MAX) {
    throw new Error(`COLOTA_SETUP_TOKEN can have at most ${SETUP_TOKEN_MAX} characters`)
  }

  // Fastify's request log would write URLs and client addresses.
  const app = Fastify({ logger: false, trustProxy: TRUST_PROXY || false })
  app.decorateRequest("user")
  app.decorateRequest("device")

  app.setErrorHandler((error: Failure, _request, reply) => {
    const status = error.statusCode ?? 500
    // Other fields of a PostgreSQL error can hold row values.
    if (status >= 500) console.error(error.stack)
    const detail = status < 500 ? error.message : undefined
    if (error.retryAfter) reply.header("retry-after", error.retryAfter)
    return reply.code(status).type("application/problem+json").send({ title: STATUS_CODES[status], status, detail })
  })
  app.setNotFoundHandler(async () => {
    throw failure(404, "Not found")
  })

  let warned = false
  app.addHook("onRequest", async (request, reply) => {
    reply.header("cache-control", "no-store")
    // With a trusted proxy, Fastify lists the proxy and the client.
    if (!warned && request.headers["x-forwarded-for"] && (request.ips?.length ?? 1) === 1) {
      warned = true
      console.warn(
        "X-Forwarded-For came from an address that is not in TRUST_PROXY. A client can send it, " +
          "but if it was your reverse proxy, everyone behind it shares one login limit"
      )
    }
    if (isFromOtherSite(request)) throw failure(403, "Requests from other sites are not allowed")
    if (request.routeOptions.config?.device) {
      const token = request.headers.authorization?.match(/^Bearer ([\w-]{1,64})$/i)?.[1]
      const device = token ? await findDevice(pool, token) : undefined
      if (!device) throw failure(401, "Unknown device")
      request.device = device
      return
    }
    if (request.routeOptions.config?.public) return

    const token = readCookie(request, SESSION_COOKIE)
    const session = token ? await findSession(pool, token) : undefined
    if (!token || !session) throw failure(401, "Not logged in")
    request.user = session.user
    if (session.renewed) setCookie(reply, SESSION_COOKIE, token, SESSION_DAYS)
  })

  /** `giveBack` runs if the queue is full, because then nothing was checked. */
  async function inPasswordQueue<T>(task: () => Promise<T>, giveBack: () => Promise<void>): Promise<T> {
    let started = false
    try {
      return await passwordQueue(() => {
        started = true
        return task()
      })
    } catch (error) {
      if (!started) await giveBack()
      throw error
    }
  }

  /** Login's limits around a password check: a remembered browser has its own, and a right password clears them. */
  async function withLoginLimits<T>(
    request: FastifyRequest,
    email: string,
    check: (knownBrowser?: string) => Promise<T>
  ): Promise<T> {
    const browser = readCookie(request, browserCookie(email))
    const known = browser !== undefined && (await isKnownBrowser(pool, browser, email)) ? browser : undefined

    // Comes before the queue, so a blocked browser or network can't fill it.
    if (known) await countBrowserAttempt(pool, known)
    else await countNetworkAttempt(pool, request.ip)
    const result = await inPasswordQueue(
      async () => {
        // Inside the queue, so a check it refuses doesn't use up an attempt.
        if (!known) await countAccountAttempt(pool, email, request.ip)
        return check(known)
      },
      () => (known ? giveBackBrowserAttempt(pool, known) : giveBackNetworkAttempt(pool, request.ip))
    )
    if (result && !known) await loginSucceeded(pool, email, request.ip)
    return result
  }

  app.get("/health", { config: { public: true } }, async () => ({ status: "ok" }))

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
            password,
            token: { type: "string", maxLength: SETUP_TOKEN_MAX }
          }
        }
      }
    },
    async ({ body, ip }, reply) => {
      await countNetworkAttempt(pool, ip)
      if (COLOTA_SETUP_TOKEN && !sameSecret(body.token ?? "", COLOTA_SETUP_TOKEN))
        throw failure(403, "Wrong setup token")
      const login = await inPasswordQueue(
        () => setUp(pool, body.name, body.email, body.password),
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
          properties: { email, password: { type: "string", maxLength: password.maxLength } }
        }
      }
    },
    async (request, reply) => {
      const { body } = request
      const login = await withLoginLimits(request, body.email, (known) => logIn(pool, body.email, body.password, known))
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
    { schema: { params: { type: "object", properties: { id: { type: "string", format: "uuid" } } } } },
    async ({ user, params }, reply) => {
      requireAdmin(user)
      if (!(await cancelInvite(pool, user, params.id))) throw failure(404, "Not found")
      return reply.code(204).send()
    }
  )

  app.post<{ Body: { token: string; name: string; email: string; password: string } }>(
    "/api/invites/accept",
    {
      config: { public: true },
      schema: {
        body: {
          type: "object",
          required: ["token", "name", "email", "password"],
          additionalProperties: false,
          properties: { token: { type: "string", maxLength: 64 }, name, email, password }
        }
      }
    },
    async ({ body, ip }, reply) => {
      await countNetworkAttempt(pool, ip)
      const gone = () => failure(404, "This invite doesn't exist or has expired")
      if (!(await isOpenInvite(pool, body.token))) throw gone()
      const login = await inPasswordQueue(
        () => acceptInvite(pool, body.token, body.name, body.email, body.password),
        () => giveBackNetworkAttempt(pool, ip)
      )
      if (!login) throw gone()
      setLoginCookies(reply, body.email, login)
      return reply.code(204).send()
    }
  )

  app.post<{ Body: { password: string } }>(
    "/api/pairings",
    {
      schema: {
        body: {
          type: "object",
          required: ["password"],
          additionalProperties: false,
          properties: { password: { type: "string", maxLength: password.maxLength } }
        }
      }
    },
    async (request, reply) => {
      const { user, body } = request
      // A device survives a password change, so a session alone must not add one.
      if (!(await withLoginLimits(request, user.email, () => checkPassword(pool, user, body.password)))) {
        throw failure(403, "Wrong password")
      }
      return reply.code(201).send(await createPairing(pool, user))
    }
  )

  app.get("/api/devices", async ({ user }) => listDevices(pool, user))

  app.delete<{ Params: { id: string }; Body: { password: string } }>(
    "/api/devices/:id",
    {
      schema: {
        params: { type: "object", properties: { id: { type: "string", format: "uuid" } } },
        body: {
          type: "object",
          required: ["password"],
          additionalProperties: false,
          properties: { password: { type: "string", maxLength: password.maxLength } }
        }
      }
    },
    async (request, reply) => {
      const { user, body, params } = request
      // A stolen session must not be able to cut the owner's phone off.
      if (!(await withLoginLimits(request, user.email, () => checkPassword(pool, user, body.password)))) {
        throw failure(403, "Wrong password")
      }
      if (!(await removeDevice(pool, user, params.id))) throw failure(404, "Not found")
      return reply.code(204).send()
    }
  )

  app.post<{ Body: { code: string; name: string } }>(
    "/v1/pair",
    {
      config: { public: true },
      schema: {
        body: {
          type: "object",
          required: ["code", "name"],
          additionalProperties: false,
          properties: { code: { type: "string", maxLength: 64 }, name }
        }
      }
    },
    async ({ body, ip }, reply) => {
      await countNetworkAttempt(pool, ip)
      const device = await pair(pool, body.code, body.name)
      if (!device) throw failure(404, "This code doesn't exist or has expired")
      return reply.code(201).send(device)
    }
  )

  // Counted before the body is read, so refused bodies count too.
  const countUploads = async ({ device }: FastifyRequest) => countUpload(pool, device.id)
  const countReads = async ({ device }: FastifyRequest) => countRead(pool, device.id)

  app.post<{ Body: { card: string } }>(
    "/v1/account",
    {
      config: { device: true },
      onRequest: countUploads,
      schema: {
        body: {
          type: "object",
          required: ["card"],
          // Refuses unknown fields instead of dropping them, so a newer app can't lose data silently.
          additionalProperties: { not: {} },
          properties: { card: { type: "string", maxLength: 4096, pattern: "^[A-Za-z0-9+/]*={0,2}$" } }
        }
      }
    },
    async ({ device, body }, reply) => {
      const bytes = Buffer.from(body.card, "base64")
      const card = readCard(bytes)
      // Later generations come with a phone switch.
      if (!card || card.generation !== 1) throw failure(400, "This card is not valid")
      const result = await registerAccount(pool, device, bytes, card)
      return reply.code(result === "registered" ? 201 : 200).send()
    }
  )

  const base64 = { type: "string", pattern: "^[A-Za-z0-9+/]*={0,2}$" }
  app.post<{ Body: { keyCopies?: string[]; blocks?: string[] } }>(
    "/v1/batches",
    {
      config: { device: true },
      bodyLimit: 4 * 1024 * 1024,
      onRequest: countUploads,
      schema: {
        body: {
          type: "object",
          additionalProperties: { not: {} },
          properties: {
            keyCopies: { type: "array", maxItems: 200, items: { ...base64, maxLength: 4096 } },
            blocks: { type: "array", maxItems: 100, items: base64 }
          }
        }
      }
    },
    async ({ device, body }) => {
      const decode = (items: string[] = []) => items.map((item) => Buffer.from(item, "base64"))
      return storeBatch(pool, device, decode(body.keyCopies), decode(body.blocks), userLimit)
    }
  )

  app.post<{ Body: { request: string } }>(
    "/v1/deletions",
    {
      config: { device: true },
      onRequest: countUploads,
      schema: {
        body: {
          type: "object",
          required: ["request"],
          additionalProperties: { not: {} },
          properties: { request: { ...base64, maxLength: 1024 } }
        }
      }
    },
    ({ device, body }) => deleteDays(pool, device, Buffer.from(body.request, "base64"))
  )

  app.post<{ Body: { card: string; adoptions: string[] } }>(
    "/v1/account/switch",
    {
      config: { device: true },
      bodyLimit: 4 * 1024 * 1024,
      onRequest: countUploads,
      schema: {
        body: {
          type: "object",
          required: ["card", "adoptions"],
          additionalProperties: { not: {} },
          properties: { card: { ...base64, maxLength: 4096 }, adoptions: { type: "array", items: base64 } }
        }
      }
    },
    async ({ device, body }, reply) => {
      const bytes = Buffer.from(body.card, "base64")
      const card = readCard(bytes)
      if (!card) throw failure(400, "This card is not valid")
      const adoptions = body.adoptions.map((adoption) => Buffer.from(adoption, "base64"))
      const result = await switchPhone(pool, device, bytes, card, adoptions)
      return reply.code(result === "switched" ? 201 : 200).send()
    }
  )

  app.post<{ Body: { request: string } }>(
    "/v1/account/read",
    {
      config: { device: true },
      onRequest: countReads,
      schema: {
        body: {
          type: "object",
          required: ["request"],
          additionalProperties: { not: {} },
          properties: { request: { ...base64, maxLength: 1024 } }
        }
      }
    },
    async ({ device, body }, reply) => {
      await allowReading(pool, device, Buffer.from(body.request, "base64"))
      return reply.code(204).send()
    }
  )

  app.get("/v1/account", { config: { device: true }, onRequest: countReads }, ({ device }) => readAccount(pool, device))

  app.get<{ Querystring: { from: number; to: number; blocks?: boolean } }>(
    "/v1/days",
    {
      config: { device: true },
      onRequest: countReads,
      schema: {
        querystring: {
          type: "object",
          required: ["from", "to"],
          additionalProperties: { not: {} },
          properties: {
            from: { type: "integer", minimum: 0, maximum: 2147483647 },
            to: { type: "integer", minimum: 0, maximum: 2147483647 },
            blocks: { type: "boolean" }
          }
        }
      }
    },
    async ({ device, query }) => {
      if (query.from > query.to) throw failure(400, "This range of days is not valid")
      return readDays(pool, device, query.from, query.to, query.blocks ?? false)
    }
  )

  app.get("/v1/device", { config: { device: true }, onRequest: countReads }, async ({ device: { id, name } }) => ({
    id,
    name
  }))

  app.get("/api/me", async ({ user: { name, email, role } }) => ({ name, email, role }))

  return app
}
