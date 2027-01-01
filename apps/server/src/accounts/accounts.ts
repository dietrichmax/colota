/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createHash, randomBytes, randomUUIDv7 } from "node:crypto"
import type { Pool, PoolClient } from "pg"
import { inHousehold, inScope, setScope } from "../db/database.ts"
import { failure } from "../errors.ts"
import { hashPassword, verifyPassword } from "./passwords.ts"
import { VERSION } from "../version.ts"

export const SESSION_DAYS = 30
/** Use extends a session up to this many days after its login, so a stolen cookie doesn't work forever. */
const MAX_SESSION_DAYS = 90
export const BROWSER_DAYS = 180
const BROWSERS_PER_USER = 20

export type User = { id: string; householdId: string; name: string; email: string; role: "admin" | "user" }

/** Tokens for two cookies. `browser` only gives this browser its own login limit. */
export type Login = { session: string; browser: string }

export function requireAdmin(user: User) {
  if (user.role !== "admin") throw failure(403, "Only admins can do this")
}

export const createToken = () => randomBytes(32).toString("base64url")
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex")

async function createSession(
  client: PoolClient,
  householdId: string,
  userId: string,
  label: string | null
): Promise<string> {
  const token = createToken()
  await client.query("delete from sessions where expires_at <= now()")
  await client.query(
    `insert into sessions (token_hash, household_id, user_id, expires_at, label)
     values (decode($1, 'hex'), $2, $3, now() + make_interval(days => $4), $5)`,
    [hashToken(token), householdId, userId, SESSION_DAYS, label]
  )
  return token
}

async function rememberBrowser(
  client: PoolClient,
  householdId: string,
  userId: string,
  knownBrowser?: string
): Promise<string> {
  if (knownBrowser) {
    await client.query(
      "update browsers set expires_at = now() + make_interval(days => $2) where token_hash = decode($1, 'hex')",
      [hashToken(knownBrowser), BROWSER_DAYS]
    )
    // Never a new token, even if this one was deleted just now: this login didn't count for the account.
    return knownBrowser
  }
  const token = createToken()
  await client.query(
    `insert into browsers (token_hash, household_id, user_id, expires_at)
     values (decode($1, 'hex'), $2, $3, now() + make_interval(days => $4))`,
    [hashToken(token), householdId, userId, BROWSER_DAYS]
  )
  // Limits how many tokens work at once.
  await client.query(
    `delete from browsers where token_hash in (
       select token_hash from browsers where user_id = $1 order by expires_at desc offset $2)`,
    [userId, BROWSERS_PER_USER]
  )
  return token
}

/** `label` names the browser, like "Firefox on Linux", in the user's list of browsers. */
export async function createLogin(
  client: PoolClient,
  householdId: string,
  userId: string,
  label: string | null,
  knownBrowser?: string
): Promise<Login> {
  return {
    session: await createSession(client, householdId, userId, label),
    browser: await rememberBrowser(client, householdId, userId, knownBrowser)
  }
}

/** Ends every session, remembered browser and pairing code of the user and signs this browser in alone. */
export async function replaceLogins(
  client: PoolClient,
  householdId: string,
  userId: string,
  label: string | null
): Promise<Login> {
  for (const table of ["sessions", "browsers", "pairings", "password_resets"]) {
    await client.query(`delete from ${table} where user_id = $1`, [userId])
  }
  return createLogin(client, householdId, userId, label)
}

export async function isSetUp(pool: Pool): Promise<boolean> {
  return Boolean((await pool.query("select 1 from setup")).rowCount)
}

export async function setUp(
  pool: Pool,
  name: string,
  email: string,
  password: string,
  label: string | null
): Promise<Login | undefined> {
  if (await isSetUp(pool)) return undefined

  const passwordHash = await hashPassword(password)
  const householdId = randomUUIDv7()
  const userId = randomUUIDv7()
  return inHousehold(pool, householdId, async (client) => {
    // A second setup waits here for the first.
    const first = await client.query("insert into setup (server_version) values ($1) on conflict do nothing", [VERSION])
    if (!first.rowCount) return undefined

    await client.query("insert into households (id) values ($1)", [householdId])
    await client.query(
      `insert into users (id, household_id, name, email, password_hash, role)
       values ($1, $2, $3, $4, $5, 'admin')`,
      [userId, householdId, name, email.toLowerCase(), passwordHash]
    )
    return createLogin(client, householdId, userId, label)
  })
}

export async function logIn(
  pool: Pool,
  email: string,
  password: string,
  label: string | null,
  knownBrowser?: string
): Promise<Login | undefined> {
  const address = email.toLowerCase()
  const user = await inScope(pool, "login_email", address, async (client) => {
    const { rows } = await client.query<{ id: string; household_id: string; password_hash: string }>(
      "select id, household_id, password_hash from users where email = $1",
      [address]
    )
    return rows[0] as (typeof rows)[0] | undefined
  })
  const correct = await verifyPassword(password, user?.password_hash)
  if (!user || !correct) return undefined
  return inHousehold(pool, user.household_id, async (client) =>
    (await holdPassword(client, user.id, user.password_hash))
      ? createLogin(client, user.household_id, user.id, label, knownBrowser)
      : undefined
  )
}

/** The hash the password matched, for `holdPassword`, or undefined when it is wrong. */
export async function checkPassword(pool: Pool, user: User, password: string): Promise<string | undefined> {
  const { rows } = await inHousehold(pool, user.householdId, (client) =>
    client.query<{ password_hash: string }>("select password_hash from users where id = $1", [user.id])
  )
  return (await verifyPassword(password, rows[0]?.password_hash)) ? rows[0].password_hash : undefined
}

/**
 * Keeps the user's password from changing until the transaction ends, if it is still the one checked. Run it before
 * acting on a checked password, or a reset that commits during the check would not stop it.
 */
export async function holdPassword(client: PoolClient, userId: string, passwordHash: string): Promise<boolean> {
  const { rowCount } = await client.query("select 1 from users where id = $1 and password_hash = $2 for share", [
    userId,
    passwordHash
  ])
  return rowCount === 1
}

/**
 * The ID of the session a request came with, kept from ending until the transaction does. 401 when a sign-out, a
 * password reset or an email change ended it meanwhile. The user comes first, as an email change locks the two.
 */
export async function holdSession(client: PoolClient, userId: string, session: string): Promise<string> {
  await client.query("select 1 from users where id = $1 for key share", [userId])
  const { rows } = await client.query<{ id: string }>(
    "select id from sessions where token_hash = decode($1, 'hex') for key share",
    [hashToken(session)]
  )
  if (!rows[0]) throw failure(401, "Signed out")
  return rows[0].id
}

/** Whether this browser has logged in to this account before. */
export function isKnownBrowser(pool: Pool, token: string, email: string): Promise<boolean> {
  const hash = hashToken(token)
  const address = email.toLowerCase()
  return inScope(pool, "browser_hash", hash, async (client) => {
    await setScope(client, "login_email", address)
    const { rowCount } = await client.query(
      `select 1 from browsers join users on users.id = user_id
       where token_hash = decode($1, 'hex') and email = $2 and expires_at > now()`,
      [hash, address]
    )
    return rowCount === 1
  })
}

export function findSession(pool: Pool, token: string): Promise<{ user: User; renewed: boolean } | undefined> {
  const hash = hashToken(token)
  return inScope(pool, "session_hash", hash, async (client) => {
    const { rows: sessions } = await client.query<{ household_id: string; user_id: string }>(
      "select household_id, user_id from sessions where token_hash = decode($1, 'hex') and expires_at > now()",
      [hash]
    )
    if (!sessions.length) return undefined
    const [{ household_id, user_id }] = sessions

    await setScope(client, "household_id", household_id)
    const { rows } = await client.query<User>(
      `select id, household_id as "householdId", name, email, role from users where id = $1`,
      [user_id]
    )
    if (!rows.length) return undefined
    // At most once a day.
    const { rowCount } = await client.query(
      `update sessions set last_used_at = now(),
         expires_at = least(now() + make_interval(days => $2), created_at + make_interval(days => $3))
       where token_hash = decode($1, 'hex') and last_used_at < now() - interval '1 day'`,
      [hash, SESSION_DAYS, MAX_SESSION_DAYS]
    )
    return { user: rows[0], renewed: rowCount === 1 }
  })
}

export async function listUsers(pool: Pool, admin: User): Promise<Omit<User, "householdId">[]> {
  const { rows } = await inHousehold(pool, admin.householdId, (client) =>
    client.query<Omit<User, "householdId">>("select id, name, email, role from users order by created_at")
  )
  return rows
}

export async function logOut(pool: Pool, user: User, token: string): Promise<void> {
  await inHousehold(pool, user.householdId, (client) =>
    client.query("delete from sessions where token_hash = decode($1, 'hex')", [hashToken(token)])
  )
}
