/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import Fastify from "fastify"
import type { Pool } from "pg"
import { checkRequests } from "./http/requestChecks.ts"
import { type Mailer, smtpMailer } from "./mail.ts"
import { accountRoutes } from "./routes/accounts.ts"
import { checkRoutes } from "./routes/checks.ts"
import { deviceRoutes } from "./routes/devices.ts"
import { historyRoutes } from "./routes/history.ts"
import { importRoutes } from "./routes/imports.ts"
import { inviteRoutes } from "./routes/invites.ts"
import { keptKeyRoutes } from "./routes/keptKey.ts"
import { liveLinkRoutes } from "./routes/liveLinks.ts"
import { passwordResetRoutes } from "./routes/passwordReset.ts"
import { phoneRoutes } from "./routes/phone.ts"
import { sessionRoutes } from "./routes/sessions.ts"
import { storageRoutes } from "./routes/storage.ts"
import { trashRoutes } from "./routes/trash.ts"
import { unlockRoutes } from "./routes/unlock.ts"
import { userRoutes } from "./routes/users.ts"
import { webRoutes } from "./routes/web.ts"
import { readSettings, type Settings } from "./settings.ts"
import type { WebFiles } from "./web/files.ts"

/** `mailer` replaces the one the SMTP settings make, for tests. */
export function buildApp(pool: Pool, settings: Settings = {}, web?: WebFiles, mailer?: Mailer) {
  const { trustProxy, setupToken, userLimit, url, mail } = readSettings(settings)
  const mails = mailer ?? (mail && smtpMailer(mail))

  // Fastify's request log would write URLs and client addresses.
  const app = Fastify({ logger: false, trustProxy })
  checkRequests(app, pool)

  app.get("/health", { config: { public: true } }, async () => ({ status: "ok" }))
  accountRoutes(app, pool, setupToken)
  inviteRoutes(app, pool)
  userRoutes(app, pool)
  passwordResetRoutes(app, pool)
  deviceRoutes(app, pool, mails, url)
  phoneRoutes(app, pool, userLimit)
  importRoutes(app, pool, userLimit)
  historyRoutes(app, pool)
  storageRoutes(app, pool, userLimit)
  trashRoutes(app, pool)
  keptKeyRoutes(app, pool)
  unlockRoutes(app, pool)
  liveLinkRoutes(app, pool)
  sessionRoutes(app, pool)
  checkRoutes(app, pool, mails)
  if (web) webRoutes(app, web)

  return app
}
