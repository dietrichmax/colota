/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createHash } from "node:crypto"
import { isIP } from "node:net"
import ipaddr from "ipaddr.js"
import type { Pool } from "pg"
import { failure } from "../errors.ts"

const PER_NETWORK = 30
const PER_ACCOUNT_AND_NETWORK = 10
const PER_ACCOUNT = 100
const PER_BROWSER = 10
// Twice what one upload every 10 seconds needs.
const UPLOADS_PER_DEVICE = 180
// A phone reads its history back in pages; a few hundred a quarter hour is far more than a full restore needs.
const READS_PER_DEVICE = 300
// The setup check sends 4 MB each time; a few rounds of fixing the proxy and checking again.
const CHECK_UPLOADS_PER_USER = 10
// Years of history go up in batches of up to 4 MiB, a few dozen at a time.
const IMPORT_UPLOADS_PER_USER = 180
// A browser waiting for its phone asks every 2 s, apart from its history reads.
const UNLOCK_POLLS_PER_USER = 600
// Some fifty days of history with dozens of thumbnails each, apart from the history reads.
const PHOTO_READS_PER_USER = 3000
// One photo is sent after the other, so a fast network sends about one a second.
const PHOTO_UPLOADS_PER_USER = 1000
// Enough for a mail that went to spam and one more try, few enough that nobody fills an inbox.
const RESET_MAILS_PER_EMAIL = 3
// Ten people on one network watching a live link, each page asking every 30 s.
const LIVE_READS_PER_NETWORK = 300
const CLEANUP_BATCH = 1000

/** One home or server often has a whole IPv6 /64, so all its addresses count as one. */
export function networkOf(ip: string): string {
  // Some proxies add a port, and each connection would count on its own.
  if (!isIP(ip)) throw failure(400, "The client address is not valid")
  // ipaddr.js refuses some zone names that Node accepts.
  const address = ipaddr.process(ip.split("%")[0])
  return address instanceof ipaddr.IPv6 ? address.parts.slice(0, 4).join(":") : address.toString()
}

const keyOf = (...parts: string[]) => createHash("sha256").update(parts.join(" ")).digest()
const networkKey = (ip: string) => keyOf("network", networkOf(ip))
const accountKey = (email: string) => keyOf("account", email.toLowerCase())
const browserKey = (token: string) => keyOf("browser", token)
const pairKey = (email: string, ip: string) => keyOf("account", email.toLowerCase(), "network", networkOf(ip))

// Counts before the attempt, so attempts sent at the same time can't get past the limit.
async function count(pool: Pool, key: Buffer, limit: number): Promise<void> {
  const { rows } = await pool.query<{ count: number; retry_after: number }>(
    `insert into attempts as a (key, count, ends_at) values ($1, 1, now() + interval '15 minutes')
     on conflict (key) do update set
       count = case when a.ends_at <= now() then 1 else a.count + 1 end,
       ends_at = case when a.ends_at <= now() then excluded.ends_at else a.ends_at end
     returning count, ceil(extract(epoch from ends_at - now()))::int as retry_after`,
    [key]
  )
  if (rows[0].count > limit) throw failure(429, "Too many attempts. Try again later", rows[0].retry_after)
}

async function giveBack(pool: Pool, key: Buffer): Promise<void> {
  await pool.query("update attempts set count = count - 1 where key = $1 and count > 0", [key])
}

export function countNetworkAttempt(pool: Pool, ip: string): Promise<void> {
  return count(pool, networkKey(ip), PER_NETWORK)
}

export async function countAccountAttempt(pool: Pool, email: string, ip: string): Promise<void> {
  // The pair comes first, so a blocked network can't use up the attempts of the whole account.
  await count(pool, pairKey(email, ip), PER_ACCOUNT_AND_NETWORK)
  try {
    await count(pool, accountKey(email), PER_ACCOUNT)
  } catch (error) {
    // Otherwise the pair could stay blocked after the account no longer is.
    await giveBack(pool, pairKey(email, ip))
    throw error
  }
}

/** For a browser that has logged in to the account before. Only someone with its cookie can use up its attempts. */
export function countBrowserAttempt(pool: Pool, token: string): Promise<void> {
  return count(pool, browserKey(token), PER_BROWSER)
}

export function countUpload(pool: Pool, deviceId: string): Promise<void> {
  return count(pool, keyOf("upload", deviceId), UPLOADS_PER_DEVICE)
}

export function countRead(pool: Pool, deviceId: string): Promise<void> {
  return count(pool, keyOf("read", deviceId), READS_PER_DEVICE)
}

/** A browser's reads and changes to its own sessions, counted per user with the same limit as a device's reads. */
export function countSessionRead(pool: Pool, userId: string): Promise<void> {
  return count(pool, keyOf("session read", userId), READS_PER_DEVICE)
}

export function countUnlockPoll(pool: Pool, userId: string): Promise<void> {
  return count(pool, keyOf("unlock poll", userId), UNLOCK_POLLS_PER_USER)
}

/** Everything a browser asks of Immich: what a key may do, the months searched and each picture shown. */
export function countPhotoRead(pool: Pool, userId: string): Promise<void> {
  return count(pool, keyOf("photo read", userId), PHOTO_READS_PER_USER)
}

export function countPhotoUpload(pool: Pool, userId: string): Promise<void> {
  return count(pool, keyOf("photo upload", userId), PHOTO_UPLOADS_PER_USER)
}

export function countCheckUpload(pool: Pool, userId: string): Promise<void> {
  return count(pool, keyOf("check upload", userId), CHECK_UPLOADS_PER_USER)
}

export function countImportUpload(pool: Pool, userId: string): Promise<void> {
  return count(pool, keyOf("import upload", userId), IMPORT_UPLOADS_PER_USER)
}

/** Counted for any email, so the answer doesn't show whether an account uses it. */
export function countResetMail(pool: Pool, email: string): Promise<void> {
  return count(pool, keyOf("reset mail", email.toLowerCase()), RESET_MAILS_PER_EMAIL)
}

/** A viewer of a live link has no account, so its network counts, apart from logins. */
export function countLiveRead(pool: Pool, ip: string): Promise<void> {
  return count(pool, keyOf("live read", networkOf(ip)), LIVE_READS_PER_NETWORK)
}

export function giveBackBrowserAttempt(pool: Pool, token: string): Promise<void> {
  return giveBack(pool, browserKey(token))
}

export function giveBackNetworkAttempt(pool: Pool, ip: string): Promise<void> {
  return giveBack(pool, networkKey(ip))
}

/**
 * Only gives the network this login back, so nobody can clear its limit by logging in to their own account.
 * The login still counts for the account, or it could create sessions without a limit.
 */
export async function loginSucceeded(pool: Pool, email: string, ip: string): Promise<void> {
  await pool.query("delete from attempts where key = $1", [pairKey(email, ip)])
  await giveBackNetworkAttempt(pool, ip)
}

export async function deleteEndedAttempts(pool: Pool): Promise<void> {
  let deleted: number | null
  do {
    // Waiting for locked rows could end in a deadlock with another server.
    const result = await pool.query(
      `delete from attempts where key = any(array(
         select key from attempts where ends_at <= now() order by ends_at limit $1 for update skip locked))`,
      [CLEANUP_BATCH]
    )
    deleted = result.rowCount
  } while (deleted === CLEANUP_BATCH)
}
