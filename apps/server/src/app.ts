/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import Fastify from "fastify"

export function buildApp() {
  // Fastify's request log would write URLs and client addresses.
  const app = Fastify({ logger: false })

  app.get("/health", async () => ({ status: "ok" }))

  return app
}
