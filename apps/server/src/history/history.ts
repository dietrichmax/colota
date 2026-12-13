/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool, PoolClient } from "pg"
import { inHousehold, inHouseholdSnapshot } from "../db/database.ts"
import type { Device } from "../devices/devices.ts"
import { failure } from "../errors.ts"

// About 15 to 30 ordinary days with their blocks; a bigger day still goes alone.
const PAGE_BYTES = 2 * 1024 * 1024
// What one inventory entry roughly adds to a page.
const ENTRY_BYTES = 200

/** A signed-in browser reads its user's history with the seed, which it opens with the password. */
export type Browser = { householdId: string; userId: string; browser: true }
type Asker = Device | Browser

/**
 * Every device of the user and its signed-in browser read: only the seed opens the blocks, so the session alone shows
 * when and how much was recorded, but no point.
 */
async function accountOf(client: PoolClient, asker: Asker): Promise<{ accountId: Buffer; keyCheck: Buffer }> {
  const { rows } = await client.query<{ account_id: Buffer; key_check: Buffer }>(
    "select account_id, key_check from account_keys where user_id = $1",
    [asker.userId]
  )
  // The app tells "set up a new account" from "take over" by this.
  if (!rows[0]) throw failure(404, "This account has no keys yet")
  return { accountId: rows[0].account_id, keyCheck: rows[0].key_check }
}

/** The email the phone wraps the seed with, and the account ID, null without keys. */
export function ownerOf(pool: Pool, device: Device): Promise<{ email: string; account: string | null }> {
  return inHousehold(pool, device.householdId, async (client) => {
    const { rows } = await client.query<{ email: string; account_id: Buffer | null }>(
      "select u.email, a.account_id from users u left join account_keys a on a.user_id = u.id where u.id = $1",
      [device.userId]
    )
    if (!rows[0]) throw failure(401, "Unknown device")
    return { email: rows[0].email, account: rows[0].account_id?.toString("base64") ?? null }
  })
}

/** `wrappedKey` says whether the browser can unlock: a password reset deletes it until the phone wraps it again. */
export function readAccount(
  pool: Pool,
  asker: Asker
): Promise<{
  account: string
  keyCheck: string
  firstDay: number | null
  lastDay: number | null
  wrappedKey: boolean
  restoreId: string
}> {
  return inHouseholdSnapshot(pool, asker.householdId, async (client) => {
    const { accountId, keyCheck } = await accountOf(client, asker)
    const { rows: span } = await client.query<{
      first: number | null
      last: number | null
      wrapped: boolean
      restore: string
    }>(
      `select min(day) as first, max(day) as last,
         (select wrapped_key is not null from account_keys where user_id = $1) as wrapped,
         (select restore_id from setup) as restore
       from blocks where user_id = $1`,
      [asker.userId]
    )
    return {
      account: accountId.toString("base64"),
      keyCheck: keyCheck.toString("base64"),
      firstDay: span[0].first,
      lastDay: span[0].last,
      wrappedKey: span[0].wrapped,
      restoreId: span[0].restore
    }
  })
}

type Stored = { hash: string; device: string; series: string; first: number; last: number; block?: string }
type Day = { day: number; inventory: Stored[] }

/**
 * Which blocks a read takes: all of them for a phone, which takes over every one at a switch; the points for the browser;
 * or, for a year, each phone's summaries of a day where it sealed one, since a summary sums up only its own phone's
 * points, and its other blocks where it didn't.
 */
type Pick = "all" | "points" | "summaries"
const PICKS: Record<Pick, string> = {
  all: "true",
  points: "not b.summary",
  summaries: `b.summary = exists (select from blocks s
    where s.user_id = b.user_id and s.day = b.day and s.device_identity = b.device_identity and s.summary)`
}

/**
 * Whole UTC days from one snapshot, so a combine during the read can't make points disappear. A page stops before the
 * day that would take it past `PAGE_BYTES`, and `next` names that day; only the days of the page are loaded.
 */
export async function readDays(
  pool: Pool,
  asker: Asker,
  from: number,
  to: number,
  withBlocks: boolean,
  pick: Pick
): Promise<{ days: Day[]; next: number | null }> {
  if (from > to) throw failure(400, "This range of days is not valid")
  return inHouseholdSnapshot(pool, asker.householdId, async (client) => {
    await accountOf(client, asker)
    const user = asker.userId
    const { rows: costs } = await client.query<{ day: number; bytes: string }>(
      `select day, sum($4 + case when $5 then octet_length(block) else 0 end) as bytes
       from blocks b where user_id = $1 and day between $2 and $3 and ${PICKS[pick]}
       group by day order by day`,
      [user, from, to, ENTRY_BYTES, withBlocks]
    )
    let total = 0
    let last = to
    let next: number | null = null
    for (const [i, row] of costs.entries()) {
      const bytes = Number(row.bytes)
      if (i > 0 && total + bytes > PAGE_BYTES) {
        last = costs[i - 1].day
        next = row.day
        break
      }
      total += bytes
    }

    const { rows: stored } = await client.query<{
      day: number
      hash: Buffer
      device_identity: Buffer
      series: Buffer
      first: number
      last: number
      block: Buffer | null
    }>(
      `select day, hash, device_identity, series, first, last, case when $4 then block end as block from blocks b
       where user_id = $1 and day between $2 and $3 and ${PICKS[pick]}
       order by day, device_identity, series, first`,
      [user, from, last, withBlocks]
    )

    const byDay = new Map<number, Day>()
    for (const row of stored) {
      if (!byDay.has(row.day)) byDay.set(row.day, { day: row.day, inventory: [] })
      byDay.get(row.day)!.inventory.push({
        hash: row.hash.toString("base64"),
        device: row.device_identity.toString("base64"),
        series: row.series.toString("base64"),
        first: row.first,
        last: row.last,
        ...(row.block && { block: row.block.toString("base64") })
      })
    }
    return { days: [...byDay.values()], next }
  })
}
