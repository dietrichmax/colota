/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { resolve } from "node:path"
import type { Pool } from "pg"
import { readHeader } from "./backups/backupFile.ts"
import { backUpBeforeUpdate } from "./backups/beforeUpdate.ts"
import { fileError } from "./backups/fileError.ts"
import { restoreBackup } from "./backups/restoreBackup.ts"
import { writeBackup } from "./backups/writeBackup.ts"
import { migrate } from "./db/database.ts"
import { createResetByEmail, RESET_MINUTES } from "./accounts/passwordResets.ts"
import { removeUserByEmail } from "./accounts/removeUser.ts"
import type { readSettings } from "./settings.ts"

export const USAGE = `Usage:
  admin.cjs reset-password <email>
  admin.cjs remove-user <email> [--yes]
  admin.cjs backup
  admin.cjs restore <file>`

type AdminSettings = Pick<ReturnType<typeof readSettings>, "url" | "backupDir">

const noAccount = (email: string) => new Error(`No account has the email ${email}`)

async function resetPassword(pool: Pool, email: string, url: string | undefined) {
  const reset = await createResetByEmail(pool, email)
  if (!reset) throw noAccount(email)
  const opening = `Open this link within ${RESET_MINUTES} minutes to set a new password for ${email}:`
  const link = `/#reset=${reset.token}`
  return url
    ? `${opening}\n${url}${link}`
    : `${opening}\n${link}\nPut the server's address in front, such as https://colota.example.com${link}, or set COLOTA_URL.`
}

const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`

/** Without `confirmed` it only says what would go. */
async function removeUser(pool: Pool, address: string, confirmed: boolean) {
  const user = await removeUserByEmail(pool, address, confirmed)
  if (!user) throw noAccount(address)
  const { name, email, role, days, phones } = user
  if (role === "admin") throw new Error(`${email} is an admin and can't be removed`)
  const account = `${name} (${email}) with ${counted(days, "day")} of history and ${counted(phones, "phone")}`
  const backups = "Older backups still contain the account, and restoring one brings it back."
  if (confirmed) return `Removed ${account}.\n${backups}`
  return `This would remove ${account}.
Places, trip edits, live links and everything else of the account go with it. The phone keeps its own points and photos stay in Immich.
${backups}

Nothing is removed yet. To save everything first:
  docker compose run --rm colota admin.cjs backup
To remove the account for good:
  docker compose run --rm colota admin.cjs remove-user '${email.replaceAll("'", "'\\''")}' --yes`
}

async function backUp(pool: Pool, dir: string) {
  const file = await writeBackup(pool, dir, "by-hand").catch((error) => {
    throw fileError(error, undefined, dir)
  })
  return `Saved ${file}`
}

async function restore(pool: Pool, file: string, dir: string) {
  const inFile = (error: unknown) => fileError(error, file, dir)
  // A file that can't be read leaves the database as it was, also when an update is due.
  await readHeader(file).catch((error) => {
    throw inFile(error)
  })
  let update: string | undefined
  await migrate(pool, async () => (update = await backUpBeforeUpdate(pool, dir)))
  const updated = update ? `Saved ${update} with the state before the update\n` : ""
  // The backup before the update already holds what the restore replaces.
  const { header, saved } = await restoreBackup(pool, file, { saveIn: update ? undefined : dir }).catch((error) => {
    throw new Error(`${updated}${inFile(error).message}`)
  })
  const before = saved ? `Saved ${saved} with the state before the restore\n` : ""
  return `${updated}${before}Restored the backup Colota Server ${header.server} made at ${header.createdAt}`
}

/** What the command prints, with links starting at `url` (COLOTA_URL). Throws with the message to show instead. */
export async function runAdminCommand(pool: Pool, args: string[], { url, backupDir }: AdminSettings): Promise<string> {
  const [command, argument] = args
  if (command === "reset-password" && args.length === 2) return resetPassword(pool, argument, url)
  const confirmed = args[2] === "--yes"
  if (command === "remove-user" && args.length === (confirmed ? 3 : 2)) return removeUser(pool, argument, confirmed)
  if (command === "backup" && args.length === 1) return backUp(pool, backupDir)
  if (command === "restore" && args.length === 2) return restore(pool, resolve(backupDir, argument), backupDir)
  throw new Error(USAGE)
}
