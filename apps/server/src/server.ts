/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { buildApp } from "./app.ts"
import { connect, migrate } from "./database.ts"

async function start() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error("DATABASE_URL is not set")

  const pool = connect(url)
  await migrate(pool)

  const port = Number(process.env.PORT) || 3000
  const app = buildApp(pool)

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void app.close().then(() => pool.end()))
  }

  await app.listen({ port, host: "0.0.0.0" })
  console.log(`Server running on port ${port}`)
}

start().catch((error: Error) => {
  console.error(`Server could not start: ${error.message}`)
  process.exit(1)
})
