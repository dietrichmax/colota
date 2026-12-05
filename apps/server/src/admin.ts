/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { runAdminCommand } from "./adminCommand.ts"
import { connect } from "./db/database.ts"
import { readSettings } from "./settings.ts"

async function main() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error("DATABASE_URL is not set")
  const settings = readSettings(process.env)
  const pool = connect(url)
  try {
    console.log(await runAdminCommand(pool, process.argv.slice(2), settings.url))
  } finally {
    await pool.end()
  }
}

main().catch((error: Error) => {
  console.error(error.message)
  process.exit(1)
})
