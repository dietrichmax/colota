/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { constants } from "node:fs"
import { access } from "node:fs/promises"
import type { FastifyInstance, FastifyRequest } from "fastify"
import type { Pool } from "pg"
import { requireAdmin } from "../accounts/accounts.ts"
import { countCheckUpload, countSessionRead } from "../http/limits.ts"
import { checkMail, type Mailer } from "../mail/mail.ts"
import { PHONE_BODY_BYTES } from "./phone.ts"

/**
 * "none" without X-Forwarded-For; "untrusted" when some proxy on the way isn't in TRUST_PROXY, with the address of the
 * one Colota Server takes for the client, which an admin's own browser never sends itself.
 */
function proxyOf(request: FastifyRequest): { proxy: "none" | "trusted" | "untrusted"; proxyAddress?: string } {
  const forwarded = request.headers["x-forwarded-for"]
  if (!forwarded) return { proxy: "none" }
  // Fastify lists the socket and every forwarded address up to the first one it doesn't trust.
  const hops = String(forwarded).split(",").length + 1
  if ((request.ips?.length ?? 1) === hops) return { proxy: "trusted" }
  return { proxy: "untrusted", proxyAddress: request.ip }
}

/** What the setup check asks the server: how requests reach it, its database, its clock and its backup folder. */
export function checkRoutes(app: FastifyInstance, pool: Pool, mailer: Mailer | undefined, backupDir: string) {
  app.get("/api/checks", async (request) => {
    requireAdmin(request.user)
    await countSessionRead(pool, request.user.id)
    const { rows } = await pool.query<{ version: string; time: number }>(
      "select current_setting('server_version') as version, (extract(epoch from now()) * 1000)::float8 as time"
    )
    const writable = await access(backupDir, constants.W_OK).then(
      () => true,
      () => false
    )
    // Uploads read Node's clock, deletions the database's, so both count.
    return {
      ...proxyOf(request),
      database: rows[0].version.split(" ")[0],
      times: [Date.now(), rows[0].time],
      backups: { dir: backupDir, writable }
    }
  })

  // Apart from the clocks above, since a mail server can take seconds to answer.
  app.get("/api/checks/mail", async (request) => {
    requireAdmin(request.user)
    await countSessionRead(pool, request.user.id)
    return checkMail(mailer)
  })

  app.register(async (scoped) => {
    scoped.addContentTypeParser(
      "application/octet-stream",
      { parseAs: "buffer", bodyLimit: PHONE_BODY_BYTES },
      (_request, _body, done) => done(null)
    )
    scoped.post(
      "/api/checks/upload",
      {
        // Before the body is read, so a refused one counts too.
        onRequest: async (request) => {
          requireAdmin(request.user)
          await countCheckUpload(pool, request.user.id)
        }
      },
      async (_request, reply) => reply.code(204).send()
    )
  })
}
