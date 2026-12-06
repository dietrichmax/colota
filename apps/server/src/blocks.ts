/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createHash } from "node:crypto"
import type { Pool, PoolClient } from "pg"
import { inHousehold } from "./db/database.ts"
import type { Device } from "./devices.ts"
import { failure } from "./errors.ts"
import { type Card, isKey, readerId, readExact, storedCard, verifySigned } from "./keys.ts"

const MAX_BLOCK_BYTES = 2 * 1024 * 1024
// A day of one point a second packs to about 0.5 MiB.
const MAX_DAY_BYTES = 8 * 1024 * 1024
const MAX_UPLOAD_NUMBER = 2 ** 31 - 1
// An X-Wing ciphertext and a 32-byte day key with its GCM tag.
const ENCAPSULATED_BYTES = 1120
const SEALED_KEY_BYTES = 48
const FIRST_DAY = Date.UTC(2000, 0, 1) / 86_400_000

export type Result =
  | "stored"
  | "already_stored"
  | "deleted"
  | "missing_key_copy"
  | "overlap"
  | "too_big"
  | "out_of_range"
  | "over_quota"
  | "invalid"
  | "conflict"

type BlockHeader = {
  v: 1
  account: string
  device: string
  generation: number
  series: string
  day: number
  first: number
  last: number
  kind: "sync" | "day" | "summary"
  key: string
  replaces: string[]
  sealed: number
}
const BLOCK_ORDER = [
  "v",
  "account",
  "device",
  "generation",
  "series",
  "day",
  "first",
  "last",
  "kind",
  "key",
  "replaces",
  "sealed"
] as const

type CopyHeader = {
  v: 1
  account: string
  device: string
  generation: number
  key: string
  day: number
  reader: string
}
const COPY_ORDER = ["v", "account", "device", "generation", "key", "day", "reader"] as const

type Recording = { accountId: Buffer; generation: number; card: Card }

/**
 * Locks the account for the whole upload, and the device, so neither a phone switch nor a removal slips past. A key
 * share still lets the device's last use be updated.
 */
export async function lockRecording(client: PoolClient, device: Device): Promise<Recording | undefined> {
  const { rows } = await client.query<{ account_id: Buffer; generation: number; card: Buffer }>(
    `select a.account_id, a.generation, c.card
     from account_keys a
     join cards c on c.user_id = a.user_id and c.generation = a.generation
     join devices d on d.id = $2 and d.identity = c.device_identity
     where a.user_id = $1
     for update of a for key share of d`,
    [device.userId, device.id]
  )
  return rows[0] && { accountId: rows[0].account_id, generation: rows[0].generation, card: storedCard(rows[0].card) }
}

const today = () => Math.floor(Date.now() / 86_400_000)
// UTC days since 1970, from 2000-01-01 to tomorrow for a phone clock slightly ahead.
const isDay = (day: unknown) => Number.isInteger(day) && (day as number) >= FIRST_DAY && (day as number) <= today() + 1

type Block = { bytes: Buffer; hash: Buffer; header: BlockHeader }
type KeyCopy = { bytes: Buffer; header: CopyHeader }

function readBlock(bytes: Buffer, recording: Recording): Block | Result {
  if (bytes.length > MAX_BLOCK_BYTES) return "too_big"
  const parts = verifySigned(Buffer.from(recording.card.sign, "base64"), "colota/block/v1", bytes, 3)
  if (!parts) return "invalid"
  const [json, iv, sealed] = parts
  const header = readExact<BlockHeader>(json, BLOCK_ORDER)
  const valid =
    header &&
    header.v === 1 &&
    header.account === recording.accountId.toString("base64") &&
    header.device === recording.card.device &&
    header.generation === recording.generation &&
    isKey(header.series, 16) &&
    isKey(header.key, 16) &&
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
  return inRange ? { bytes, hash: createHash("sha256").update(bytes).digest(), header } : "out_of_range"
}

function readKeyCopy(bytes: Buffer, recording: Recording): KeyCopy | Result {
  const parts = verifySigned(Buffer.from(recording.card.sign, "base64"), "colota/key-copy/v1", bytes, 3)
  if (!parts) return "invalid"
  const [json, encapsulated, sealed] = parts
  const header = readExact<CopyHeader>(json, COPY_ORDER)
  const valid =
    header &&
    header.v === 1 &&
    header.account === recording.accountId.toString("base64") &&
    header.device === recording.card.device &&
    header.generation === recording.generation &&
    isKey(header.key, 16) &&
    isDay(header.day) &&
    // The account's own readers only, until sharing adds others.
    [recording.card.kem, recording.card.recovery].some((key) => readerId(key).toString("base64") === header.reader) &&
    encapsulated.length === ENCAPSULATED_BYTES &&
    sealed.length === SEALED_KEY_BYTES
  return valid ? { bytes, header } : "invalid"
}

/** Blocks and key copies of the user, against the limit the admin may set. */
export async function storedBytes(client: PoolClient, user: string): Promise<number> {
  const { rows } = await client.query<{ size: string }>(
    `select (select coalesce(sum(octet_length(block)), 0) from blocks where user_id = $1)
       + (select coalesce(sum(octet_length(copy)), 0) from key_copies where user_id = $1) as size`,
    [user]
  )
  return Number(rows[0].size)
}

/** Never overwrites: the same copy again is "already stored", another one for the same key and reader is refused. */
async function storeKeyCopy(client: PoolClient, device: Device, copy: KeyCopy, userLimit?: number): Promise<Result> {
  const key = Buffer.from(copy.header.key, "base64")
  const reader = Buffer.from(copy.header.reader, "base64")
  const { rows } = await client.query<{ day: number; copy: Buffer; reader: Buffer }>(
    "select day, copy, reader from key_copies where user_id = $1 and key_id = $2",
    [device.userId, key]
  )
  const same = rows.find((row) => row.reader.equals(reader))
  if (same) return same.copy.equals(copy.bytes) ? "already_stored" : "conflict"
  if (rows.some((row) => row.day !== copy.header.day)) return "conflict"
  if (userLimit !== undefined && (await storedBytes(client, device.userId)) + copy.bytes.length > userLimit) {
    return "over_quota"
  }
  await client.query(
    `insert into key_copies (user_id, household_id, key_id, reader, day, generation, copy)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [device.userId, device.householdId, key, reader, copy.header.day, copy.header.generation, copy.bytes]
  )
  return "stored"
}

/** Stores a block and replaces exactly the blocks it names. */
async function storeBlock(
  client: PoolClient,
  device: Device,
  recording: Recording,
  block: Block,
  userLimit?: number
): Promise<Result> {
  const { header, hash, bytes } = block
  const user = device.userId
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
  const { rows: overlapping } = await client.query<{ hash: Buffer; first: number; last: number; size: number }>(
    `select hash, first, last, octet_length(block) as size from blocks
     where user_id = $1 and day = $2 and device_identity = $3 and generation = $4 and series = $5
       and first <= $7 and last >= $6`,
    [user, header.day, identity, header.generation, series, header.first, header.last]
  )
  // A block may only replace blocks inside its own range, and exactly the ones it signed.
  const inside = overlapping.every((row) => row.first >= header.first && row.last <= header.last)
  const named = overlapping.map((row) => row.hash.toString("base64")).sort()
  if (!inside || JSON.stringify(named) !== JSON.stringify([...header.replaces].sort())) return "overlap"

  // A key serves the days of one UTC month, so a reader opens 12 keys for a year instead of 365.
  const readers = [recording.card.kem, recording.card.recovery].map(readerId)
  const copies = await client.query(
    `select 1 from key_copies
     where user_id = $1 and key_id = $2 and generation = $4 and reader = any($5::bytea[])
       and date_trunc('month', date '1970-01-01' + day) = date_trunc('month', date '1970-01-01' + $3::int)`,
    [user, Buffer.from(header.key, "base64"), header.day, header.generation, readers]
  )
  if (copies.rowCount !== 2) return "missing_key_copy"

  const replaced = overlapping.reduce((size, row) => size + row.size, 0)
  const { rows: day } = await client.query<{ size: string }>(
    "select coalesce(sum(octet_length(block)), 0) as size from blocks where user_id = $1 and day = $2",
    [user, header.day]
  )
  if (Number(day[0].size) - replaced + bytes.length > MAX_DAY_BYTES) return "over_quota"
  if (userLimit !== undefined && (await storedBytes(client, user)) - replaced + bytes.length > userLimit) {
    return "over_quota"
  }

  const old = overlapping.map((row) => row.hash)
  await client.query("delete from blocks where user_id = $1 and hash = any($2::bytea[])", [user, old])
  await client.query(
    "insert into replaced_hashes (user_id, household_id, hash, day) select $1, $2, unnest($3::bytea[]), $4",
    [user, device.householdId, old, header.day]
  )
  await client.query(
    `insert into blocks (user_id, household_id, day, device_identity, generation, series, first, last, summary, key_id,
       hash, block)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      user,
      device.householdId,
      header.day,
      identity,
      header.generation,
      series,
      header.first,
      header.last,
      header.kind === "summary",
      Buffer.from(header.key, "base64"),
      hash,
      bytes
    ]
  )
  return "stored"
}

type Answer = { hash: string; result: Result }

/**
 * One transaction for the whole upload, under the account's row lock. Key copies go first, because a block is only
 * stored once both the phone and the recovery key can read its key.
 */
export function storeBatch(
  pool: Pool,
  device: Device,
  keyCopies: Buffer[],
  blocks: Buffer[],
  userLimit?: number
): Promise<{ keyCopies: Answer[]; blocks: Answer[] }> {
  const hashOf = (bytes: Buffer) => createHash("sha256").update(bytes).digest("base64")
  return inHousehold(pool, device.householdId, async (client) => {
    const recording = await lockRecording(client, device)
    if (!recording) throw failure(403, "This device is not the account's recording phone")
    const copyAnswers: Answer[] = []
    for (const bytes of keyCopies) {
      const copy = readKeyCopy(bytes, recording)
      const result = typeof copy === "string" ? copy : await storeKeyCopy(client, device, copy, userLimit)
      copyAnswers.push({ hash: hashOf(bytes), result })
    }
    const blockAnswers: Answer[] = []
    for (const bytes of blocks) {
      const block = readBlock(bytes, recording)
      const result = typeof block === "string" ? block : await storeBlock(client, device, recording, block, userLimit)
      blockAnswers.push({ hash: hashOf(bytes), result })
    }
    await client.query("delete from replaced_hashes where user_id = $1 and replaced_at < now() - interval '30 days'", [
      device.userId
    ])
    return { keyCopies: copyAnswers, blocks: blockAnswers }
  })
}

type DeleteRequest = { v: 1; account: string; device: string; from: number; to: number; until: number }
const DELETE_ORDER = ["v", "account", "device", "from", "to", "until"] as const
const MAX_DELETE_SECONDS = 60 * 60

/**
 * Deletes whole UTC days at once: blocks, key copies and adoptions, on a request signed by the recording phone, so a
 * token alone can't wipe the history. The range is cut to the days a block can have. The hashes stay 30 days, so a
 * late retry is "already stored", and a block of these days sealed before the answer's `deletedAt` is "deleted".
 */
export function deleteDays(pool: Pool, device: Device, bytes: Buffer): Promise<{ deletedAt: number }> {
  return inHousehold(pool, device.householdId, async (client) => {
    const recording = await lockRecording(client, device)
    if (!recording) throw failure(403, "This device is not the account's recording phone")
    const [json] = verifySigned(Buffer.from(recording.card.sign, "base64"), "colota/delete/v1", bytes, 1) ?? []
    const request = json && readExact<DeleteRequest>(json, DELETE_ORDER)
    const now = Date.now() / 1000
    const valid =
      request &&
      request.v === 1 &&
      request.account === recording.accountId.toString("base64") &&
      request.device === recording.card.device &&
      [request.from, request.to, request.until].every(Number.isInteger) &&
      request.from <= request.to &&
      request.until > now &&
      request.until <= now + MAX_DELETE_SECONDS
    if (!valid) throw failure(400, "This request is not valid")
    const from = Math.max(request.from, FIRST_DAY)
    const to = Math.min(request.to, today() + 1)
    const user = device.userId
    // A whole second, so the phone can seal anything newer at exactly this time or later, whatever its clock says.
    const { rows } = await client.query<{ at: string }>("select ceil(extract(epoch from now()))::bigint as at")
    const deletedAt = Number(rows[0].at)
    if (from <= to) {
      await client.query(
        `insert into deletions (user_id, household_id, day, deleted_at)
         select $1, $2, generate_series($3::int, $4::int), to_timestamp($5)
         on conflict (user_id, day) do update set deleted_at = excluded.deleted_at`,
        [user, device.householdId, from, to, deletedAt]
      )
      const { rows: keys } = await client.query<{ key_id: Buffer }>(
        `with gone as (delete from blocks where user_id = $1 and day between $2 and $3
           returning user_id, household_id, hash, day, key_id),
         moved as (insert into replaced_hashes (user_id, household_id, hash, day)
           select user_id, household_id, hash, day from gone)
         select distinct key_id from gone`,
        [user, from, to]
      )
      await client.query("delete from adoptions where user_id = $1 and day between $2 and $3", [user, from, to])
      // A key serves its whole month, so its copies go only once no other day uses it.
      await client.query(
        `delete from key_copies k where user_id = $1 and (day between $2 and $3 or key_id = any($4::bytea[]))
           and not exists (select 1 from blocks b where b.user_id = $1 and b.key_id = k.key_id)`,
        [user, from, to, keys.map((row) => row.key_id)]
      )
    }
    return { deletedAt }
  })
}
