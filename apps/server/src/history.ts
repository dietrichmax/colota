/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool, PoolClient } from "pg"
import { inHousehold, inHouseholdSnapshot } from "./db/database.ts"
import type { Device } from "./devices.ts"
import { failure } from "./errors.ts"
import { readerId, readExact, storedCard, verifySigned } from "./keys.ts"

// About 15 to 30 ordinary days with their blocks; a bigger day still goes alone.
const PAGE_BYTES = 2 * 1024 * 1024
// What one inventory entry roughly adds to a page.
const ENTRY_BYTES = 200
const MAX_READ_SECONDS = 60 * 60

type Reader = { accountId: Buffer; generation: number; reader: Buffer }

/** A signed-in browser reads its user's history with the recovery key, which it opens with the password. */
export type Browser = { householdId: string; userId: string; browser: true }
type Asker = Device | Browser

/**
 * Only the recording phone reads, with its own key, and a new phone that showed a root-signed request reads for a
 * switch, with the recovery key. A browser reads with the recovery key, which it opens with the password; its
 * session alone shows when and how much was recorded, but no point.
 */
async function readerOf(client: PoolClient, asker: Asker): Promise<Reader> {
  const { rows } = await client.query<{
    account_id: Buffer
    generation: number
    card: Buffer
    recording: boolean
    recovery: boolean
  }>(
    `select a.account_id, a.generation, c.card, d.identity = c.device_identity as recording,
       coalesce(d.read_until > now(), false) as recovery
     from account_keys a
     join cards c on c.user_id = a.user_id and c.generation = a.generation
     left join devices d on d.id = $2
     where a.user_id = $1`,
    [asker.userId, "browser" in asker ? null : asker.id]
  )
  const row = rows[0]
  // The app tells "set up a new account" from "restore with the recovery key" by this.
  if (!row) throw failure(404, "This account has no keys yet")
  const recovery = "browser" in asker || row.recovery
  if (!(recovery || row.recording)) throw failure(403, "This device may not read the history")
  const card = storedCard(row.card)
  // A grant wins, so a phone that crashed right after its switch still gets the recovery copies.
  const reader = readerId(recovery ? card.recovery : card.kem)
  return { accountId: row.account_id, generation: row.generation, reader }
}

type ReadRequest = { v: 1; account: string; device: string; until: number }
const READ_ORDER = ["v", "account", "device", "until"] as const

/** The email the phone wraps the recovery key with, and the account ID a read request names, null without keys. */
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

/**
 * A phone proves it holds the recovery key, and may then read the recovery copies for at most an hour: a new phone to
 * prepare a switch, the recording phone to get its day keys back after a crash.
 */
export function allowReading(pool: Pool, device: Device, bytes: Buffer): Promise<void> {
  return inHousehold(pool, device.householdId, async (client) => {
    const { rows } = await client.query<{ account_id: Buffer; card: Buffer; device_identity: Buffer }>(
      `select a.account_id, c.card, c.device_identity from account_keys a
       join cards c on c.user_id = a.user_id and c.generation = a.generation
       where a.user_id = $1`,
      [device.userId]
    )
    if (!rows.length) throw failure(404, "This account has no keys yet")
    const root = Buffer.from(storedCard(rows[0].card).root, "base64")
    const [json] = verifySigned(root, "colota/read/v1", bytes, 1) ?? []
    const request = json && readExact<ReadRequest>(json, READ_ORDER)
    const now = Date.now() / 1000
    const valid =
      request &&
      request.v === 1 &&
      request.account === rows[0].account_id.toString("base64") &&
      request.device === device.id &&
      Number.isInteger(request.until) &&
      request.until > now &&
      request.until <= now + MAX_READ_SECONDS
    if (!valid) throw failure(400, "This request is not valid")
    // Not an old recording phone that kept the root key: it must not read again after a switch.
    const { rowCount } = await client.query(
      "update devices set read_until = to_timestamp($2) where id = $1 and (identity is null or identity = $3)",
      [device.id, request.until, rows[0].device_identity]
    )
    if (!rowCount) throw failure(403, "This device can't ask to read")
  })
}

/** `wrappedKey` says whether the browser can unlock: a password reset deletes it until the phone wraps it again. */
export function readAccount(
  pool: Pool,
  asker: Asker
): Promise<{
  account: string
  generation: number
  cards: string[]
  firstDay: number | null
  lastDay: number | null
  wrappedKey: boolean
}> {
  return inHouseholdSnapshot(pool, asker.householdId, async (client) => {
    const { accountId, generation } = await readerOf(client, asker)
    const { rows } = await client.query<{ card: Buffer }>(
      "select card from cards where user_id = $1 order by generation",
      [asker.userId]
    )
    const { rows: span } = await client.query<{ first: number | null; last: number | null; wrapped: boolean }>(
      `select min(day) as first, max(day) as last,
         (select wrapped_key is not null from account_keys where user_id = $1) as wrapped
       from blocks where user_id = $1`,
      [asker.userId]
    )
    return {
      account: accountId.toString("base64"),
      generation,
      cards: rows.map((row) => row.card.toString("base64")),
      firstDay: span[0].first,
      lastDay: span[0].last,
      wrappedKey: span[0].wrapped
    }
  })
}

type Stored = {
  hash: string
  generation: number
  series: string
  first: number
  last: number
  key: string
  block?: string
}
type Day = { day: number; inventory: Stored[]; adoption: string | null; keyCopies: string[] }

/**
 * Which blocks a read takes: all of them for a phone, which vouches for each at a switch; the points for the browser;
 * or, for a year, a day's summaries of the newest generation that has one, since that phone summed up the whole day,
 * and the points of a day without any.
 */
export type Pick = "all" | "points" | "summaries"
const PICKS: Record<Pick, string> = {
  all: "true",
  points: "not b.summary",
  summaries: `b.summary = exists (select from blocks s where s.user_id = b.user_id and s.day = b.day and s.summary)
    and (not b.summary
      or b.generation = (select max(generation) from blocks s where s.user_id = b.user_id and s.day = b.day and s.summary))`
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
    const { reader } = await readerOf(client, asker)
    const user = asker.userId
    const { rows: costs } = await client.query<{ day: number; bytes: string }>(
      `select day, sum(bytes) as bytes from (
         select day, $5 + case when $6 then octet_length(block) else 0 end as bytes
         from blocks b where user_id = $1 and day between $3 and $4 and ${PICKS[pick]}
         union all
         select day, octet_length(copy) from key_copies where user_id = $1 and reader = $2 and day between $3 and $4
         union all
         select day, octet_length(adoption) from adoptions where user_id = $1 and day between $3 and $4
       ) as items group by day order by day`,
      [user, reader, from, to, ENTRY_BYTES, withBlocks]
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
      generation: number
      series: Buffer
      first: number
      last: number
      key_id: Buffer
      block: Buffer | null
    }>(
      `select day, hash, generation, series, first, last, key_id, case when $4 then block end as block from blocks b
       where user_id = $1 and day between $2 and $3 and ${PICKS[pick]}
       order by day, device_identity, generation, series, first`,
      [user, from, last, withBlocks]
    )
    // A key serves its whole month, so the page also gets the copies of keys first used before it.
    const { rows: copies } = await client.query<{ day: number; key_id: Buffer; copy: Buffer }>(
      `select day, key_id, copy from key_copies k where user_id = $1 and reader = $2
         and (day between $3 and $4
           or key_id in (select key_id from blocks b where user_id = $1 and day between $3 and $4 and ${PICKS[pick]}))
       order by key_id`,
      [user, reader, from, last]
    )

    const { rows: adoptions } = await client.query<{ day: number; adoption: Buffer }>(
      "select day, adoption from adoptions where user_id = $1 and day between $2 and $3",
      [user, from, last]
    )

    const byDay = new Map<number, Day>()
    const dayOf = (day: number) => {
      if (!byDay.has(day)) byDay.set(day, { day, inventory: [], adoption: null, keyCopies: [] })
      return byDay.get(day)!
    }
    for (const row of stored) {
      dayOf(row.day).inventory.push({
        hash: row.hash.toString("base64"),
        generation: row.generation,
        series: row.series.toString("base64"),
        first: row.first,
        last: row.last,
        key: row.key_id.toString("base64"),
        ...(row.block && { block: row.block.toString("base64") })
      })
    }
    const firstUse = new Map<string, number>()
    for (const row of stored.toReversed()) firstUse.set(row.key_id.toString("hex"), row.day)
    for (const row of copies) {
      const day = row.day >= from && row.day <= last ? row.day : firstUse.get(row.key_id.toString("hex"))!
      dayOf(day).keyCopies.push(row.copy.toString("base64"))
    }
    for (const row of adoptions) dayOf(row.day).adoption = row.adoption.toString("base64")
    return { days: [...byDay.values()].sort((a, b) => a.day - b.day), next }
  })
}
