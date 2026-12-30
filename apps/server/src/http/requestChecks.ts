/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { randomBytes } from "node:crypto"
import { STATUS_CODES } from "node:http"
import type { FastifyInstance, FastifyRequest } from "fastify"
import type { Pool } from "pg"
import { findSession, SESSION_DAYS, type User } from "../accounts/accounts.ts"
import { readCookie, SESSION_COOKIE, setCookie } from "./cookies.ts"
import { type Device, findDevice } from "../devices/devices.ts"
import { type Failure, failure } from "../errors.ts"
import { countRead, countUpload } from "./limits.ts"
import { browserLoads } from "../settings.ts"

declare module "fastify" {
  interface FastifyContextConfig {
    public?: boolean
    /** Needs a device token instead of a login, and counts against that device's upload or read limit. */
    device?: "upload" | "read"
  }
  interface FastifyRequest {
    user: User
    device: Device
  }
}

// SameSite cookies don't stop other apps on the same domain. A read of the page's own files needs no check, since a
// link from another site has to open the page.
function isFromOtherSite({ method, headers }: FastifyRequest, read: boolean): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(method)) {
    return read && ["same-site", "cross-site"].includes(String(headers["sec-fetch-site"]))
  }
  if (headers["sec-fetch-site"]) return headers["sec-fetch-site"] !== "same-origin"
  if (headers.origin === undefined) return false
  // The page itself is served over HTTPS or on this machine, so plain HTTP under the same name is another page.
  const origin = URL.parse(headers.origin)
  return !origin || origin.host !== headers.host || !browserLoads(origin)
}

/** Problem details for every error, and the login or device token check every route goes through. */
export function checkRequests(app: FastifyInstance, pool: Pool) {
  app.decorateRequest("user")
  app.decorateRequest("device")

  app.setErrorHandler((error: Failure, _request, reply) => {
    const status = error?.statusCode ?? 500
    // The user reports it from the response, and the admin finds the log line by it.
    const errorId = status >= 500 ? randomBytes(4).toString("hex") : undefined
    // Other fields of a PostgreSQL error can hold row values.
    if (errorId) console.error(`Error ${errorId}: ${error?.stack ?? String(error)}`)
    const detail = status < 500 ? error.message : undefined
    if (error?.retryAfter) reply.header("retry-after", error.retryAfter)
    return reply
      .code(status)
      .type("application/problem+json")
      .send({ title: STATUS_CODES[status], status, detail, errorId })
  })
  app.setNotFoundHandler(async () => {
    throw failure(404, "Not found")
  })
  // Android's HttpURLConnection names this type on every DELETE without a body, which Fastify would refuse with 415.
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (request, body, done) => {
    if (request.routeOptions.config?.device && body === "") done(null)
    else done(failure(415, "Unsupported media type"))
  })

  let warned = false
  app.addHook("onRequest", async (request, reply) => {
    reply.headers({ "cache-control": "no-store", "cross-origin-resource-policy": "same-origin" })
    // With a trusted proxy, Fastify lists the proxy and the client.
    if (!warned && request.headers["x-forwarded-for"] && (request.ips?.length ?? 1) === 1) {
      warned = true
      console.warn(
        "X-Forwarded-For came from an address that is not in TRUST_PROXY. A client can send it, " +
          "but if it was your reverse proxy, everyone behind it shares one login limit"
      )
    }
    const { device: limit, public: open } = request.routeOptions.config ?? {}
    // Before anything is counted, or another site's page could use up the user's limits, or without a login those of
    // a live link's viewers.
    const read = !limit && (!open || request.url.startsWith("/api/"))
    if (isFromOtherSite(request, read)) throw failure(403, "Requests from other sites are not allowed")
    if (limit) {
      const token = request.headers.authorization?.match(/^Bearer ([\w-]{1,64})$/i)?.[1]
      const device = token ? await findDevice(pool, token) : undefined
      if (!device) throw failure(401, "Unknown device")
      request.device = device
      // Before the body is read, so refused bodies count too.
      await (limit === "upload" ? countUpload : countRead)(pool, device.id)
      return
    }
    if (open) return

    const token = readCookie(request, SESSION_COOKIE)
    const session = token ? await findSession(pool, token) : undefined
    if (!token || !session) throw failure(401, "Not logged in")
    request.user = session.user
    if (session.renewed) setCookie(reply, SESSION_COOKIE, token, SESSION_DAYS)
  })
}
