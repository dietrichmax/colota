/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool } from "pg"
import { createResetByEmail, RESET_MINUTES } from "./passwordResets.ts"

export const USAGE = "Usage: admin.cjs reset-password <email>"

/** What the command prints, with the link starting at `url` (COLOTA_URL). Throws with the message to show instead. */
export async function runAdminCommand(pool: Pool, args: string[], url?: string): Promise<string> {
  const [command, email] = args
  if (args.length !== 2 || command !== "reset-password") throw new Error(USAGE)
  const reset = await createResetByEmail(pool, email)
  if (!reset) throw new Error(`No account has the email ${email}`)
  const opening = `Open this link within ${RESET_MINUTES} minutes to set a new password for ${email}:`
  const link = `/#reset=${reset.token}`
  return url
    ? `${opening}\n${url}${link}`
    : `${opening}\n${link}\nPut the server's address in front, such as https://colota.example.com${link}, or set COLOTA_URL.`
}
