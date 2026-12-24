/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { randomBytes } from "node:crypto"
import type { Pool } from "pg"
import { createToken, hashToken, type User } from "../accounts/accounts.ts"
import { storeBlocks } from "./blocks.ts"
import { inHousehold } from "../db/database.ts"
import { failure } from "../errors.ts"

/**
 * A new import for the session, whose blocks carry the returned ID as their device. Its token stays in the page's memory,
 * so a session cookie alone can't write under it. Undefined while the account has no keys, since nothing could open what
 * the browser seals.
 */
export function createImport(
  pool: Pool,
  user: User,
  session: string
): Promise<{ id: string; token: string } | undefined> {
  return inHousehold(pool, user.householdId, async (client) => {
    const keys = await client.query("select 1 from account_keys where user_id = $1", [user.id])
    if (!keys.rowCount) return undefined
    // Before the session: an email change locks the user and then deletes the sessions.
    await client.query("select 1 from users where id = $1 for key share", [user.id])
    const identity = randomBytes(16)
    const token = createToken()
    const { rowCount } = await client.query(
      `insert into imports (identity, token_hash, household_id, user_id, session_id)
       select $1, decode($2, 'hex'), $3, $4, id from sessions where token_hash = decode($5, 'hex') for key share`,
      [identity, hashToken(token), user.householdId, user.id, hashToken(session)]
    )
    // A sign-out, a password reset or an email change meanwhile deleted the session.
    if (!rowCount) throw failure(401, "Signed out")
    return { id: identity.toString("base64"), token }
  })
}

/**
 * Stores an import's blocks under the account's row lock, as a phone's upload does, but all of them or none: a summary
 * stored without its day would count twice once the browser seals that day again.
 */
export function storeImportBatch(
  pool: Pool,
  user: User,
  session: string,
  token: string,
  blocks: Buffer[],
  userLimit?: number
) {
  return inHousehold(pool, user.householdId, async (client) => {
    const { rows } = await client.query<{ account_id: Buffer; identity: Buffer }>(
      `select a.account_id, i.identity from account_keys a
       join imports i on i.token_hash = decode($2, 'hex') and i.user_id = a.user_id
       join sessions s on s.id = i.session_id and s.token_hash = decode($3, 'hex')
       where a.user_id = $1
       for update of a for key share of i`,
      [user.id, hashToken(token), hashToken(session)]
    )
    if (!rows[0]) throw failure(404, "This import is not this browser's")
    const owner = { userId: user.id, householdId: user.householdId }
    const uploader = { accountId: rows[0].account_id, identity: rows[0].identity }
    await client.query("savepoint batch")
    const answer = await storeBlocks(client, owner, uploader, blocks, userLimit)
    const refused = answer.blocks.find(({ result }) => result !== "stored" && result !== "already_stored")
    if (!refused) return answer
    await client.query("rollback to savepoint batch")
    return { blocks: answer.blocks.map(({ hash }) => ({ hash, result: refused.result })) }
  })
}
