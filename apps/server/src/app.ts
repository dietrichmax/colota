/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import Fastify from "fastify"
import type { Pool } from "pg"
import { checkRequests } from "./http/requestChecks.ts"
import { accountRoutes } from "./routes/accounts.ts"
import { deviceRoutes } from "./routes/devices.ts"
import { inviteRoutes } from "./routes/invites.ts"
import { phoneRoutes } from "./routes/phone.ts"
import { readSettings, type Settings } from "./settings.ts"

export function buildApp(pool: Pool, settings: Settings = {}) {
  const { trustProxy, setupToken, userLimit } = readSettings(settings)

  // Fastify's request log would write URLs and client addresses.
  const app = Fastify({ logger: false, trustProxy })
  checkRequests(app, pool)

  app.get("/health", { config: { public: true } }, async () => ({ status: "ok" }))
  accountRoutes(app, pool, setupToken)
  inviteRoutes(app, pool)
  deviceRoutes(app, pool)
  phoneRoutes(app, pool, userLimit)

  return app
}
