/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { join } from "node:path"
import { buildApp } from "./app.ts"
import { BackupJobs } from "./backups/backupJobs.ts"
import { backUpBeforeUpdate } from "./backups/beforeUpdate.ts"
import { connect, migrate } from "./db/database.ts"
import { deleteEndedAttempts } from "./http/limits.ts"
import { deleteEndedLiveLinks } from "./liveLinks/liveLinks.ts"
import { deleteExpiredSeeds } from "./accounts/expiredSeeds.ts"
import { smtpMailer } from "./mail/mail.ts"
import { readSettings } from "./settings.ts"
import { afterAWholeInterval, mailSilentPhones } from "./devices/silentPhones.ts"
import { UpdateCheck } from "./updates/updateCheck.ts"
import { VERSION } from "./version.ts"
import { loadWeb } from "./web/files.ts"

async function start() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error("DATABASE_URL is not set")

  const { url: address, mail, backupDir } = readSettings(process.env)
  const mailer = mail && smtpMailer(mail)
  const pool = connect(url)
  await migrate(pool, async () => {
    console.log(`Backing up the database before the update to ${VERSION}`)
    const file = await backUpBeforeUpdate(pool, backupDir)
    if (file) console.log(`Saved ${file} before the update`)
  })

  const cleanUp = () =>
    deleteEndedAttempts(pool).catch((error: Error) => console.error(`Cleanup failed: ${error.message}`))
  void cleanUp()
  setInterval(cleanUp, 15 * 60 * 1000).unref()
  // An ended live link's points go within a minute.
  const endLiveLinks = () =>
    deleteEndedLiveLinks(pool).catch((error: Error) => console.error(`Live link cleanup failed: ${error.message}`))
  void endLiveLinks()
  setInterval(endLiveLinks, 60 * 1000).unref()
  const dropExpiredSeeds = () =>
    deleteExpiredSeeds(pool).catch((error: Error) => console.error(`Key cleanup failed: ${error.message}`))
  void dropExpiredSeeds()
  setInterval(dropExpiredSeeds, 60 * 1000).unref()
  const backups = new BackupJobs(pool, backupDir)
  const backUp = () =>
    backups.runScheduled().catch((error: Error) => console.error(`Scheduled backup: ${error.message}`))
  void backUp()
  setInterval(backUp, 60 * 1000).unref()
  const updates = new UpdateCheck(pool)
  void updates.run()
  setInterval(() => void updates.run(), 24 * 60 * 60 * 1000).unref()
  if (mailer) {
    const tick = afterAWholeInterval(
      () =>
        pool.query("select 1").then(
          () => true,
          () => false
        ),
      () => mailSilentPhones(pool, mailer, address)
    )
    const mailSilent = () => tick().catch((error: Error) => console.error(`Silence mail failed: ${error.message}`))
    setInterval(mailSilent, 15 * 60 * 1000).unref()
  }

  const port = Number(process.env.PORT) || 3000
  const webDir = join(import.meta.dirname, "web")
  const web = loadWeb(webDir)
  if (!web) console.warn(`No web UI in ${webDir}, so the server answers only the API`)
  const app = buildApp(pool, process.env, web, mailer, backups, updates)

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
