/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { type Browser, readAccount, readDays } from "../history.ts"
import { dayRange } from "../http/schemas.ts"
import { countSessionRead } from "../limits.ts"
import { readWrappedKey } from "../wrappedKey.ts"

const browserOf = (user: { householdId: string; id: string }): Browser => ({
  householdId: user.householdId,
  userId: user.id,
  browser: true
})

/** The history for a signed-in browser, which opens it with the recovery key. */
export function historyRoutes(app: FastifyInstance, pool: Pool) {
  app.get("/api/account", async ({ user }) => {
    await countSessionRead(pool, user.id)
    const account = await readAccount(pool, browserOf(user))
    return { ...account, unlockable: (await readWrappedKey(pool, user)) !== undefined }
  })

  app.get<{ Querystring: { from: number; to: number; blocks?: boolean } }>(
    "/api/days",
    { schema: { querystring: dayRange } },
    async ({ user, query }) => {
      await countSessionRead(pool, user.id)
      return readDays(pool, browserOf(user), query.from, query.to, query.blocks ?? false)
    }
  )
}
