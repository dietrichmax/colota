/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { join } from "node:path"
import { buildApp } from "./app.ts"
import { connect, migrate } from "./db/database.ts"
import { deleteEndedAttempts } from "./limits.ts"
import { deleteEndedLiveLinks } from "./liveLinks.ts"
import { loadWeb } from "./web/files.ts"

async function start() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error("DATABASE_URL is not set")

  const pool = connect(url)
  await migrate(pool)

  const cleanUp = () =>
    deleteEndedAttempts(pool).catch((error: Error) => console.error(`Cleanup failed: ${error.message}`))
  void cleanUp()
  setInterval(cleanUp, 15 * 60 * 1000).unref()
  // An ended live link's points go within a minute.
  const endLiveLinks = () =>
    deleteEndedLiveLinks(pool).catch((error: Error) => console.error(`Live link cleanup failed: ${error.message}`))
  void endLiveLinks()
  setInterval(endLiveLinks, 60 * 1000).unref()

  const port = Number(process.env.PORT) || 3000
  const webDir = join(import.meta.dirname, "web")
  const web = loadWeb(webDir)
  if (!web) console.warn(`No web UI in ${webDir}, so the server answers only the API`)
  const app = buildApp(pool, process.env, web)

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
