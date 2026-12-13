/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool } from "pg"
import { inScope } from "../db/database.ts"
import { type Mailer, sendLater, silentPhoneMail } from "../mail/mail.ts"

/** Marks each phone before its mail goes out, so a failed mail is logged and not retried. */
export async function mailSilentPhones(pool: Pool, mailer: Mailer, url: string | undefined): Promise<void> {
  const { rows } = await inScope(pool, "silence_sweep", "on", (client) =>
    client.query<{ name: string; email: string; lastContact: Date }>(
      `update devices d set mailed_silence = coalesce(d.last_used_at, d.created_at)
       from users u
       where u.id = d.user_id and d.mail_when_silent
         and coalesce(d.last_used_at, d.created_at) < now() - interval '24 hours'
         and d.mailed_silence is distinct from coalesce(d.last_used_at, d.created_at)
       returning d.name, u.email, d.mailed_silence as "lastContact"`
    )
  )
  for (const { name, email, lastContact } of rows) sendLater(mailer, silentPhoneMail(email, name, lastContact, url))
}

/**
 * Sweeps only when the database also answered at the tick before, so after a start or an outage the phones get a whole
 * interval to reach the server before their silence is judged.
 */
export function afterAWholeInterval(reachable: () => Promise<boolean>, sweep: () => Promise<void>) {
  let before = false
  return async () => {
    const now = await reachable()
    const ready = before && now
    before = now
    if (ready) await sweep()
  }
}
