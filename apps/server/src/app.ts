/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import Fastify from "fastify"
import type { Pool } from "pg"
import { checkRequests } from "./http/requestChecks.ts"
import type { Mailer } from "./mail/mail.ts"
import { accountRoutes } from "./routes/accounts.ts"
import { checkRoutes } from "./routes/checks.ts"
import { deviceRoutes } from "./routes/devices.ts"
import { historyRoutes } from "./routes/history.ts"
import { immichRoutes } from "./routes/immich.ts"
import { importRoutes } from "./routes/imports.ts"
import { inviteRoutes } from "./routes/invites.ts"
import { keptKeyRoutes } from "./routes/keptKey.ts"
import { liveLinkRoutes } from "./routes/liveLinks.ts"
import { mapRoutes } from "./routes/map.ts"
import { passwordResetRoutes } from "./routes/passwordReset.ts"
import { phoneRoutes } from "./routes/phone.ts"
import { sealedListRoutes } from "./routes/sealedLists.ts"
import { sessionRoutes } from "./routes/sessions.ts"
import { storageRoutes } from "./routes/storage.ts"
import { trashRoutes } from "./routes/trash.ts"
import { unlockRoutes } from "./routes/unlock.ts"
import { updateRoutes } from "./routes/updates.ts"
import { userRoutes } from "./routes/users.ts"
import { webRoutes } from "./routes/web.ts"
import { BackupJobs } from "./backups/backupJobs.ts"
import { backupRoutes } from "./routes/backups.ts"
import { setupRoutes } from "./routes/setup.ts"
import { readSettings, type Settings } from "./settings.ts"
import { UpdateCheck } from "./updates/updateCheck.ts"
import type { WebFiles } from "./web/files.ts"
import { MapSources } from "./web/mapSource.ts"

/**
 * Without a `mailer` no mail goes out; `server.ts` makes it from the SMTP settings and passes the `backups` and
 * `updates` it runs every day.
 */
export function buildApp(
  pool: Pool,
  settings: Settings = {},
  web?: WebFiles,
  mailer?: Mailer,
  backups?: BackupJobs,
  updates = new UpdateCheck(pool)
) {
  const { trustProxy, setupToken, userLimit, url, backupDir } = readSettings(settings)

  // Fastify's request log would write URLs and client addresses. An idle connection is closed after 90 seconds, which
  // is longer than the Immich search waits. A request has 20 minutes to arrive, the time 4 MiB take at 28 kbit/s.
  const app = Fastify({ logger: false, trustProxy, connectionTimeout: 90_000, requestTimeout: 1_200_000 })
  checkRequests(app, pool)

  app.get("/health", { config: { public: true } }, async () => ({ status: "ok" }))
  const jobs = backups ?? new BackupJobs(pool, backupDir)
  setupRoutes(app, pool, setupToken, jobs, mailer !== undefined && url !== undefined)
  accountRoutes(app, pool, mailer, url)
  inviteRoutes(app, pool)
  userRoutes(app, pool)
  passwordResetRoutes(app, pool, mailer, url)
  deviceRoutes(app, pool, mailer, url)
  phoneRoutes(app, pool, userLimit)
  importRoutes(app, pool, userLimit)
  historyRoutes(app, pool)
  storageRoutes(app, pool, userLimit, backupDir)
  trashRoutes(app, pool)
  sealedListRoutes(app, pool)
  immichRoutes(app, pool)
  keptKeyRoutes(app, pool)
  unlockRoutes(app, pool)
  liveLinkRoutes(app, pool)
  sessionRoutes(app, pool)
  checkRoutes(app, pool, mailer, backupDir)
  backupRoutes(app, pool, jobs)
  updateRoutes(app, pool, updates)
  const mapSources = new MapSources(pool, jobs)
  mapRoutes(app, pool, mapSources)
  // So no request waits on the database for it, as one would on a restore's locks.
  app.addHook("onReady", async () => void (await mapSources.current()))
  if (web) webRoutes(app, web, mapSources)

  return app
}
