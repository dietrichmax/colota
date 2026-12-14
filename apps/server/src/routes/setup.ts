/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createHash, timingSafeEqual } from "node:crypto"
import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { isSetUp, setUp } from "../accounts/accounts.ts"
import { browserLabel } from "../accounts/browserLabel.ts"
import type { BackupJobs } from "../backups/backupJobs.ts"
import { readFolder, restorableName } from "../backups/backupList.ts"
import { failure } from "../errors.ts"
import { setLoginCookies } from "../http/cookies.ts"
import { countNetworkAttempt, giveBackNetworkAttempt } from "../http/limits.ts"
import { inPasswordQueue } from "../http/loginLimits.ts"
import { email, loginKey, name } from "../http/schemas.ts"
import { SETUP_TOKEN_MAX } from "../settings.ts"
import { VERSION } from "../version.ts"

const token = { type: "string", maxLength: SETUP_TOKEN_MAX }

function sameSecret(a: string, b: string): boolean {
  const [hashA, hashB] = [a, b].map((value) => createHash("sha256").update(value).digest())
  return timingSafeEqual(hashA, hashB)
}

/**
 * The first account, or a backup restored in its place, while the server has no setup. `resetByMail` tells the sign-in
 * page whether Forgot password? can mail a link.
 */
export function setupRoutes(
  app: FastifyInstance,
  pool: Pool,
  setupToken: string | undefined,
  jobs: BackupJobs,
  resetByMail: boolean
) {
  let setUpSeen = false
  const isSetUpNow = async () => (setUpSeen ||= await isSetUp(pool))

  app.get("/api/setup", { config: { public: true } }, async () => {
    const { restore } = jobs
    // A restore holds every table, so while one runs the answer comes from memory; only an admin restores a set-up server.
    if (restore?.state === "running") {
      if (!restore.fromSetup) return { needed: false, needsToken: false, resetByMail }
      return { needed: true, needsToken: Boolean(setupToken), version: VERSION, restore: "running" }
    }
    // Also once set up, so a page whose restore a setup beat doesn't take that for its own.
    const failed = restore?.fromSetup && restore.state === "failed" ? "failed" : null
    if (await isSetUpNow()) return { needed: false, needsToken: false, resetByMail, ...(failed && { restore: failed }) }
    return { needed: true, needsToken: Boolean(setupToken), version: VERSION, restore: failed }
  })

  /**
   * A restore holds `attempts` and `setup`, so a running one answers first; the count comes before the token, so guessing
   * counts.
   */
  async function checkSetupOpen(ip: string, sent: string | undefined) {
    if (jobs.restore?.state === "running") throw failure(409, "A restore is running")
    await countNetworkAttempt(pool, ip)
    if (setupToken && !sameSecret(sent ?? "", setupToken)) throw failure(403, "Wrong setup token")
    if (await isSetUpNow()) throw failure(409, "This server is already set up")
  }

  app.post<{ Body: { name: string; email: string; password: string; token?: string } }>(
    "/api/setup",
    {
      config: { public: true },
      schema: {
        body: {
          type: "object",
          required: ["name", "email", "password"],
          additionalProperties: false,
          properties: { name, email, password: loginKey, token }
        }
      }
    },
    async ({ body, ip, headers }, reply) => {
      await checkSetupOpen(ip, body.token)
      const login = await inPasswordQueue(
        () => setUp(pool, body.name, body.email, body.password, browserLabel(headers["user-agent"])),
        () => giveBackNetworkAttempt(pool, ip)
      )
      if (!login) throw failure(409, "This server is already set up")
      setLoginCookies(reply, body.email, login)
      return reply.code(204).send()
    }
  )

  app.post<{ Body: { token?: string } }>(
    "/api/setup/backups",
    {
      config: { public: true },
      schema: { body: { type: "object", additionalProperties: false, properties: { token } } }
    },
    async ({ body, ip }) => {
      await checkSetupOpen(ip, body.token)
      return { dir: jobs.dir, ...(await readFolder(jobs.dir)), restore: jobs.restore ?? null }
    }
  )

  app.post<{ Body: { name: string; token?: string } }>(
    "/api/setup/restore",
    {
      config: { public: true },
      schema: {
        body: {
          type: "object",
          required: ["name"],
          additionalProperties: false,
          properties: { name: { type: "string", minLength: 1, maxLength: 255 }, token }
        }
      }
    },
    async ({ body, ip }, reply) => {
      await checkSetupOpen(ip, body.token)
      const name = await restorableName(jobs.dir, body.name)
      if (!name) throw failure(404, `There is no backup ${body.name} that this server can read`)
      if (!jobs.startRestore(name, { fromSetup: true })) throw failure(409, "A restore is running")
      return reply.code(202).send()
    }
  )
}
