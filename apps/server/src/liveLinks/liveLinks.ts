/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createHash, randomBytes } from "node:crypto"
import type { Pool, PoolClient } from "pg"
import type { User } from "../accounts/accounts.ts"
import { MAX_BLOCK_BYTES, today } from "../history/blocks.ts"
import { inHousehold, inScope } from "../db/database.ts"
import type { Device } from "../devices/devices.ts"
import { failure } from "../errors.ts"
import { readExact, unframe } from "../history/bytes.ts"

export const LIVE_HOURS = [1, 8, 24]
const MAX_RUNNING = 3
// A day of one point a second sent every minute takes about 0.4 MiB.
const MAX_LINK_BYTES = 8 * 1024 * 1024
// What a viewer gets at once; it asks again for the rest.
const PAGE_BYTES = 2 * 1024 * 1024

type LiveResult = "stored" | "already_stored" | "invalid" | "too_big" | "out_of_range" | "over_quota"

type LiveHeader = { v: 1; link: string; day: number; sealed: number }
const LIVE_ORDER = ["v", "link", "day", "sealed"] as const

type LiveLink = { id: string; createdAt: Date; endsAt: Date }

const linkId = (id: Buffer) => id.toString("base64url")

/** A new link of the phone's, or undefined while its user has as many running as allowed. */
export function createLiveLink(pool: Pool, device: Device, hours: number): Promise<LiveLink | undefined> {
  return inHousehold(pool, device.householdId, async (client) => {
    // Two links created at once can't both pass the count.
    await client.query("select 1 from users where id = $1 for no key update", [device.userId])
    const { rows } = await client.query<{ running: number }>(
      "select count(*)::int as running from live_links where user_id = $1 and ends_at > now()",
      [device.userId]
    )
    if (rows[0].running >= MAX_RUNNING) return undefined
    const id = randomBytes(16)
    const created = await client.query<{ createdAt: Date; endsAt: Date }>(
      `insert into live_links (id, household_id, user_id, device_id, ends_at)
       values ($1, $2, $3, $4, now() + make_interval(hours => $5))
       returning created_at as "createdAt", ends_at as "endsAt"`,
      [id, device.householdId, device.userId, device.id, hours]
    )
    return { id: linkId(id), ...created.rows[0] }
  })
}

/** The user's running links, each with the name of the phone that sends its points. */
export function userLiveLinks(pool: Pool, user: User): Promise<(LiveLink & { device: string })[]> {
  return inHousehold(pool, user.householdId, async (client) => {
    const { rows } = await client.query<{ id: Buffer; createdAt: Date; endsAt: Date; device: string }>(
      `select l.id, l.created_at as "createdAt", l.ends_at as "endsAt", d.name as device
       from live_links l join devices d on d.id = l.device_id
       where l.user_id = $1 and l.ends_at > now() order by l.created_at`,
      [user.id]
    )
    return rows.map((row) => ({ ...row, id: linkId(row.id) }))
  })
}

/** Ends a link of the phone's, or with only a user any of the user's, and deletes its points. */
export function endLiveLink(
  pool: Pool,
  owner: { householdId: string; userId: string; deviceId?: string },
  id: Buffer
): Promise<boolean> {
  return inHousehold(pool, owner.householdId, async (client) => {
    const { rowCount } = await client.query(
      "delete from live_links where id = $1 and user_id = $2 and ($3::uuid is null or device_id = $3)",
      [id, owner.userId, owner.deviceId ?? null]
    )
    return rowCount === 1
  })
}

/** The server can't open a live block, but reads its header, the additional data of its encryption. */
function readLiveBlock(bytes: Buffer, id: Buffer, firstDay: number): LiveHeader | LiveResult {
  if (bytes.length > MAX_BLOCK_BYTES) return "too_big"
  const parts = unframe(bytes, 3)
  if (!parts) return "invalid"
  const [json, iv, sealed] = parts
  const header = readExact<LiveHeader>(json, LIVE_ORDER)
  const valid =
    header &&
    header.v === 1 &&
    header.link === id.toString("base64") &&
    Number.isInteger(header.day) &&
    Number.isInteger(header.sealed) &&
    iv.length === 12 &&
    sealed.length >= 16
  if (!valid) return "invalid"
  // The last fix before the link may lie in the UTC day before.
  const inRange =
    header.day >= firstDay - 1 && header.day <= today() + 1 && Math.abs(header.sealed - Date.now() / 1000) <= 86_400
  return inRange ? header : "out_of_range"
}

async function lockLink(client: PoolClient, device: Device, id: Buffer) {
  const { rows } = await client.query<{ firstDay: number }>(
    `select floor(extract(epoch from created_at) / 86400)::int as "firstDay"
     from live_links where id = $1 and device_id = $2 and ends_at > now() for update`,
    [id, device.id]
  )
  if (!rows[0]) throw failure(404, "No running live link of this phone's")
  return rows[0].firstDay
}

/** Stores the phone's blocks of a running link in the order they came. */
export function storeLiveBlocks(
  pool: Pool,
  device: Device,
  id: Buffer,
  blocks: Buffer[]
): Promise<{ blocks: { hash: string; result: LiveResult }[] }> {
  return inHousehold(pool, device.householdId, async (client) => {
    const firstDay = await lockLink(client, device, id)
    const { rows } = await client.query<{ size: string; number: number }>(
      `select coalesce(sum(octet_length(block)), 0) as size, coalesce(max(number), 0) as number
       from live_blocks where link_id = $1`,
      [id]
    )
    let size = Number(rows[0].size)
    let number = rows[0].number
    const answers: { hash: string; result: LiveResult }[] = []
    for (const bytes of blocks) {
      const hash = createHash("sha256").update(bytes).digest()
      answers.push({ hash: hash.toString("base64"), result: await store(bytes, hash) })
    }
    return { blocks: answers }

    async function store(bytes: Buffer, hash: Buffer): Promise<LiveResult> {
      const header = readLiveBlock(bytes, id, firstDay)
      if (typeof header === "string") return header
      const seen = await client.query("select 1 from live_blocks where link_id = $1 and hash = $2", [id, hash])
      if (seen.rowCount) return "already_stored"
      if (size + bytes.length > MAX_LINK_BYTES) return "over_quota"
      number += 1
      size += bytes.length
      await client.query(
        "insert into live_blocks (link_id, household_id, number, hash, block) values ($1, $2, $3, $4, $5)",
        [id, device.householdId, number, hash, bytes]
      )
      return "stored"
    }
  })
}

type LiveView = { endsAt: Date; blocks: { number: number; block: string }[]; more: boolean }

/** The blocks after `after`, up to a page; undefined once the link ended, also before the cleanup deletes it. */
export function readLive(pool: Pool, id: Buffer, after: number): Promise<LiveView | undefined> {
  return inScope(pool, "live_link", id.toString("hex"), async (client) => {
    const link = await client.query<{ endsAt: Date }>(
      `select ends_at as "endsAt" from live_links where id = $1 and ends_at > now()`,
      [id]
    )
    if (!link.rows[0]) return undefined
    // Always the first block, then as many as fit the page.
    const { rows } = await client.query<{ number: number; block: Buffer; total: string }>(
      `select number, block, total from (
         select number, block, sum(octet_length(block)) over (order by number) as running, count(*) over () as total
         from live_blocks where link_id = $1 and number > $2
       ) page where running - octet_length(block) < $3 order by number`,
      [id, after, PAGE_BYTES]
    )
    return {
      endsAt: link.rows[0].endsAt,
      blocks: rows.map((row) => ({ number: row.number, block: row.block.toString("base64") })),
      more: rows.length > 0 && rows.length < Number(rows[0].total)
    }
  })
}

/** Deletes ended links of every household with their points; the viewer's page is refused from the end anyway. */
export async function deleteEndedLiveLinks(pool: Pool): Promise<void> {
  await inScope(pool, "live_sweep", "on", (client) => client.query("delete from live_links where ends_at <= now()"))
}
