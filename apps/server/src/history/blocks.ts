/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createHash } from "node:crypto"
import type { Pool, PoolClient } from "pg"
import { inHousehold } from "../db/database.ts"
import type { Device } from "../devices/devices.ts"
import { failure } from "../errors.ts"
import { readExact, unframe } from "./bytes.ts"

export const MAX_BLOCK_BYTES = 2 * 1024 * 1024
// A day of one point a second packs to about 0.5 MiB.
const MAX_DAY_BYTES = 8 * 1024 * 1024
const MAX_UPLOAD_NUMBER = 2 ** 31 - 1
const FIRST_DAY = Date.UTC(2000, 0, 1) / 86_400_000

type Result =
  "stored" | "already_stored" | "deleted" | "overlap" | "too_big" | "out_of_range" | "over_quota" | "invalid"

type BlockHeader = {
  v: 2
  account: string
  device: string
  series: string
  day: number
  first: number
  last: number
  kind: "sync" | "day" | "summary"
  replaces: string[]
  sealed: number
}
const BLOCK_ORDER = ["v", "account", "device", "series", "day", "first", "last", "kind", "replaces", "sealed"] as const

/** Who writes blocks: the account and the ID its blocks carry as `device`, the recording phone's or an import's. */
type Uploader = { accountId: Buffer; identity: Buffer }

/** Whose blocks they are. */
export type Owner = Pick<Device, "userId" | "householdId">

/**
 * Locks the account for the whole upload, and the device, so neither a phone switch nor a removal slips past. A key
 * share still lets the device's last use be updated. Any other device than the recording phone gets 403.
 */
export async function lockRecording(client: PoolClient, device: Device): Promise<Uploader> {
  const { rows } = await client.query<{ account_id: Buffer; device_identity: Buffer }>(
    `select a.account_id, a.device_identity
     from account_keys a
     join devices d on d.id = $2 and d.identity = a.device_identity
     where a.user_id = $1
     for update of a for key share of d`,
    [device.userId, device.id]
  )
  if (!rows[0]) throw failure(403, "This device is not the account's recording phone")
  return { accountId: rows[0].account_id, identity: rows[0].device_identity }
}

export const today = () => Math.floor(Date.now() / 86_400_000)
// UTC days since 1970, from 2000-01-01 to tomorrow for a phone clock slightly ahead.
const isDay = (day: unknown) => Number.isInteger(day) && (day as number) >= FIRST_DAY && (day as number) <= today() + 1

const isKey = (value: unknown, length: number) =>
  typeof value === "string" &&
  Buffer.from(value, "base64").length === length &&
  Buffer.from(value, "base64").toString("base64") === value

type Block = { bytes: Buffer; hash: Buffer; header: BlockHeader }

/** The server can't open a block, but its header is the additional data of its encryption, so it reads that. */
function readHeader(bytes: Buffer, uploader: Uploader): BlockHeader | Result {
  if (bytes.length > MAX_BLOCK_BYTES) return "too_big"
  const parts = unframe(bytes, 3)
  if (!parts) return "invalid"
  const [json, iv, sealed] = parts
  const header = readExact<BlockHeader>(json, BLOCK_ORDER)
  const valid =
    header &&
    header.v === 2 &&
    header.account === uploader.accountId.toString("base64") &&
    header.device === uploader.identity.toString("base64") &&
    isKey(header.series, 16) &&
    ["sync", "day", "summary"].includes(header.kind) &&
    Number.isInteger(header.sealed) &&
    Array.isArray(header.replaces) &&
    header.replaces.every((hash) => isKey(hash, 32)) &&
    iv.length === 12 &&
    sealed.length >= 16
  if (!valid) return "invalid"
  const inRange =
    isDay(header.day) &&
    header.sealed >= FIRST_DAY * 86_400 &&
    header.sealed <= Date.now() / 1000 + 86_400 &&
    Number.isInteger(header.first) &&
    Number.isInteger(header.last) &&
    header.first >= 1 &&
    header.first <= header.last &&
    header.last <= MAX_UPLOAD_NUMBER
  return inRange ? header : "out_of_range"
}

/** The user's blocks, as the storage limit counts them. */
export async function storedBytes(client: PoolClient, user: string): Promise<number> {
  const { rows } = await client.query<{ size: string }>(
    "select coalesce(sum(octet_length(block)), 0) as size from blocks where user_id = $1",
    [user]
  )
  return Number(rows[0].size)
}

/** What the user's blocks take and may take, in bytes. */
type Space = { used: number; limit: number }

/** Stores a block, counted into `space`, and replaces exactly the blocks it names. */
async function storeBlock(client: PoolClient, owner: Owner, block: Block, space: Space): Promise<Result> {
  const { header, hash, bytes } = block
  const user = owner.userId
  const seen = await client.query(
    `select 1 from blocks where user_id = $1 and hash = $2
     union all select 1 from replaced_hashes where user_id = $1 and hash = $2`,
    [user, hash]
  )
  if (seen.rowCount) return "already_stored"
  const deleted = await client.query(
    "select 1 from deletions where user_id = $1 and day = $2 and deleted_at > to_timestamp($3)",
    [user, header.day, header.sealed]
  )
  if (deleted.rowCount) return "deleted"

  const series = Buffer.from(header.series, "base64")
  const identity = Buffer.from(header.device, "base64")
  // One block more than the header names already refuses it, and a day can hold tens of thousands.
  const { rows: overlapping } = await client.query<{ hash: Buffer; first: number; last: number; size: number }>(
    `select hash, first, last, octet_length(block) as size from blocks
     where user_id = $1 and day = $2 and device_identity = $3 and series = $4 and first <= $6 and last >= $5
     limit $7`,
    [user, header.day, identity, series, header.first, header.last, header.replaces.length + 1]
  )
  // A block may only replace blocks inside its own range, and exactly the ones its header names.
  const inside = overlapping.every((row) => row.first >= header.first && row.last <= header.last)
  const named = overlapping.map((row) => row.hash.toString("base64")).sort()
  if (!inside || JSON.stringify(named) !== JSON.stringify([...header.replaces].sort())) return "overlap"

  const replaced = overlapping.reduce((size, row) => size + row.size, 0)
  const { rows: day } = await client.query<{ size: string }>(
    "select coalesce(sum(octet_length(block)), 0) as size from blocks where user_id = $1 and day = $2",
    [user, header.day]
  )
  if (Number(day[0].size) - replaced + bytes.length > MAX_DAY_BYTES) return "over_quota"
  if (space.used - replaced + bytes.length > space.limit) return "over_quota"

  const old = overlapping.map((row) => row.hash)
  await client.query("delete from blocks where user_id = $1 and hash = any($2::bytea[])", [user, old])
  await client.query("insert into replaced_hashes (user_id, household_id, hash) select $1, $2, unnest($3::bytea[])", [
    user,
    owner.householdId,
    old
  ])
  await client.query(
    `insert into blocks (user_id, household_id, day, device_identity, series, first, last, summary, hash, block)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      user,
      owner.householdId,
      header.day,
      identity,
      series,
      header.first,
      header.last,
      header.kind === "summary",
      hash,
      bytes
    ]
  )
  space.used += bytes.length - replaced
  return "stored"
}

type Answer = { hash: string; result: Result }

/** Answers each block in the caller's transaction, which must hold the account's row lock. */
export async function storeBlocks(
  client: PoolClient,
  owner: Owner,
  uploader: Uploader,
  blocks: Buffer[],
  userLimit: number
): Promise<{ blocks: Answer[] }> {
  const answers: Answer[] = []
  // Read once: a user can hold millions of tiny blocks, and a sum per block would keep the connection busy for long.
  const space = { used: await storedBytes(client, owner.userId), limit: userLimit }
  for (const bytes of blocks) {
    const hash = createHash("sha256").update(bytes).digest()
    const header = readHeader(bytes, uploader)
    const result = typeof header === "string" ? header : await storeBlock(client, owner, { bytes, hash, header }, space)
    answers.push({ hash: hash.toString("base64"), result })
  }
  await client.query("delete from replaced_hashes where user_id = $1 and replaced_at < now() - interval '30 days'", [
    owner.userId
  ])
  return { blocks: answers }
}

/** One transaction for the whole upload, under the account's row lock. */
export function storeBatch(
  pool: Pool,
  device: Device,
  blocks: Buffer[],
  userLimit: number
): Promise<{ blocks: Answer[] }> {
  return inHousehold(pool, device.householdId, async (client) => {
    const recording = await lockRecording(client, device)
    return storeBlocks(client, device, recording, blocks, userLimit)
  })
}

/**
 * Deletes whole UTC days at once, for the recording phone. The range is cut to the days a block can have. The hashes
 * stay 30 days, so a late retry is "already stored", and a block of these days sealed before the answer's `deletedAt`
 * is "deleted".
 */
export function deleteDays(pool: Pool, device: Device, from: number, to: number): Promise<{ deletedAt: number }> {
  if (from > to) throw failure(400, "This range of days is not valid")
  return inHousehold(pool, device.householdId, async (client) => {
    await lockRecording(client, device)
    const first = Math.max(from, FIRST_DAY)
    const last = Math.min(to, today() + 1)
    const user = device.userId
    // A whole second, so the phone can seal anything newer at exactly this time or later, whatever its clock says.
    const { rows } = await client.query<{ at: string }>("select ceil(extract(epoch from now()))::bigint as at")
    const deletedAt = Number(rows[0].at)
    if (first <= last) {
      await client.query(
        `insert into deletions (user_id, household_id, day, deleted_at)
         select $1, $2, generate_series($3::int, $4::int), to_timestamp($5)
         on conflict (user_id, day) do update set deleted_at = excluded.deleted_at`,
        [user, device.householdId, first, last, deletedAt]
      )
      await client.query(
        `with gone as (delete from blocks where user_id = $1 and day between $2 and $3
           returning user_id, household_id, hash)
         insert into replaced_hashes (user_id, household_id, hash)
           select user_id, household_id, hash from gone`,
        [user, first, last]
      )
    }
    return { deletedAt }
  })
}
