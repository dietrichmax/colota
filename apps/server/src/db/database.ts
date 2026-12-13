/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import pg, { type Pool, type PoolClient } from "pg"
import { migrations } from "./migrations.ts"

export function connect(url: string): Pool {
  const pool = new pg.Pool({
    connectionString: url,
    statement_timeout: 30_000,
    idle_in_transaction_session_timeout: 30_000
  })
  // pg crashes the process on a lost connection without these.
  pool.on("error", (error) => console.error(`Database connection lost: ${error.message}`))
  pool.on("connect", (client) => client.on("error", () => {}))
  return pool
}

async function transaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>, begin = "begin"): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query(begin)
    const result = await work(client)
    await client.query("commit")
    return result
  } catch (error) {
    // Fails if the connection is gone, but PostgreSQL has rolled back by then.
    await client.query("rollback").catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

type Scope =
  | "household_id"
  | "login_email"
  | "session_hash"
  | "browser_hash"
  | "invite_hash"
  | "pairing_hash"
  | "device_hash"
  | "reset_hash"
  | "live_link"
  | "live_sweep"
  | "silence_sweep"
  | "backup"

export async function setScope(client: PoolClient, scope: Scope, value: string): Promise<void> {
  await client.query("select set_config($1, $2, true)", [`app.${scope}`, value])
}

export function inScope<T>(
  pool: Pool,
  scope: Scope,
  value: string,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  return transaction(pool, async (client) => {
    await setScope(client, scope, value)
    return work(client)
  })
}

export function inHousehold<T>(pool: Pool, householdId: string, work: (client: PoolClient) => Promise<T>): Promise<T> {
  return inScope(pool, "household_id", householdId, work)
}

/** One snapshot for several reads, so a write in between can't show up in some of them and not in others. */
export function inHouseholdSnapshot<T>(
  pool: Pool,
  householdId: string,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  return transaction(
    pool,
    async (client) => {
      await setScope(client, "household_id", householdId)
      return work(client)
    },
    "begin isolation level repeatable read read only"
  )
}

export async function migrate(pool: Pool): Promise<void> {
  await transaction(pool, async (client) => {
    const role = await client.query(
      "select 1 from pg_roles where rolname = current_user and (rolsuper or rolbypassrls)"
    )
    if (role.rowCount) {
      throw new Error("The database role must not be a superuser or have BYPASSRLS, or households are not separated")
    }

    await client.query("set local statement_timeout = 0")
    // Several servers may start at once.
    await client.query("select pg_advisory_xact_lock(hashtext('colota migrations'))")
    await client.query(
      "create table if not exists migrations (id int primary key, applied_at timestamptz not null default now())"
    )
    const { rows } = await client.query<{ version: number }>("select coalesce(max(id), 0) as version from migrations")
    const { version } = rows[0]
    if (version > migrations.length) {
      throw new Error(`The database is at version ${version}, but this server only knows ${migrations.length}`)
    }
    for (const [index, sql] of migrations.entries()) {
      if (index < version) continue
      await client.query(sql)
      await client.query("insert into migrations (id) values ($1)", [index + 1])
    }
  })
}
