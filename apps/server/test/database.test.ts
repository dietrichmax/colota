import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { after, before, test } from "node:test"
import pg from "pg"
import { inHousehold, migrate } from "../src/db/database.ts"
import { migrations } from "../src/db/migrations.ts"
import { createDatabase } from "./database.ts"

const { name, pool, superuser, url, drop } = await createDatabase()
// Like two servers starting at once.
before(() => Promise.all([migrate(pool), migrate(pool)]))
after(drop)

async function createHousehold(): Promise<string> {
  const id = randomUUID()
  await inHousehold(pool, id, (client) => client.query("insert into households (id) values ($1)", [id]))
  return id
}

test("every migration runs once, also when two servers start together or one starts again", async () => {
  await migrate(pool)

  const { rows } = await pool.query("select id from migrations order by id")

  assert.deepEqual(
    rows.map((row) => row.id),
    migrations.map((_, index) => index + 1)
  )
})

test("a query without a where clause only sees its own household", async () => {
  const a = await createHousehold()
  await createHousehold()

  const seen = await inHousehold(pool, a, (client) => client.query("select id from households"))
  const changed = await inHousehold(pool, a, (client) => client.query("update households set id = id"))

  assert.deepEqual(seen.rows, [{ id: a }])
  assert.equal(changed.rowCount, 1)
})

test("a household cannot add a row to another household", async () => {
  const a = await createHousehold()
  const id = randomUUID()

  await assert.rejects(
    inHousehold(pool, a, (client) => client.query("insert into households (id) values ($1)", [id])),
    /row-level security/
  )
})

test("no household is visible outside its transaction, even on a connection that was used for one", async (t) => {
  const single = new pg.Pool({ connectionString: url, max: 1 })
  t.after(() => single.end())
  const a = await createHousehold()

  const inside = await inHousehold(single, a, (client) => client.query("select id from households"))
  const outside = await single.query("select id from households")

  assert.equal(inside.rowCount, 1)
  assert.equal(outside.rowCount, 0)
})

test("nothing is saved when the work fails halfway", async () => {
  const id = randomUUID()

  await assert.rejects(
    inHousehold(pool, id, async (client) => {
      await client.query("insert into households (id) values ($1)", [id])
      throw new Error("failed halfway")
    }),
    /failed halfway/
  )

  const { rowCount } = await inHousehold(pool, id, (client) => client.query("select 1 from households"))
  assert.equal(rowCount, 0)
})

test("the server keeps working after it loses a connection in the middle of a transaction", async () => {
  const id = await createHousehold()

  await assert.rejects(
    inHousehold(pool, id, async (client) => {
      const { rows } = await client.query("select pg_backend_pid() as pid")
      await superuser.query("select pg_terminate_backend($1)", [rows[0].pid])
      await client.query("select 1")
    })
  )

  const { rowCount } = await inHousehold(pool, id, (client) => client.query("select 1 from households"))
  assert.equal(rowCount, 1)
})

test("a request that gets no connection fails after ten seconds, so it doesn't wait behind slow ones without an end", () => {
  assert.equal(pool.options.connectionTimeoutMillis, 10_000)
})

test("the server refuses a role that skips row-level security", async (t) => {
  await assert.rejects(migrate(superuser), /must not be a superuser/)

  await superuser.query(`alter role ${name} bypassrls`)
  t.after(() => superuser.query(`alter role ${name} nobypassrls`))
  await assert.rejects(migrate(pool), /BYPASSRLS/)
})

test("an older server refuses a database that a newer one has changed", async (t) => {
  const newer = migrations.length + 1
  await pool.query("insert into migrations (id) values ($1)", [newer])
  t.after(() => pool.query("delete from migrations where id = $1", [newer]))

  await assert.rejects(migrate(pool), /only knows/)
})

test("every table with household data has forced row-level security and a household policy", async () => {
  const { rows } = await superuser.query<{ name: string }>(
    `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and not (c.relrowsecurity and c.relforcerowsecurity
       and exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'household'))
     order by 1`
  )

  // Attempts are counted before anyone is known, by hashed keys; the others hold no household data.
  assert.deepEqual(
    rows.map((row) => row.name),
    ["attempts", "map_layers", "migrations", "setup"]
  )
})

test("a backup reads every table with row-level security but the photos lists and writes none", async () => {
  const { rows } = await superuser.query<{ name: string }>(
    `select c.relname as name from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relrowsecurity
       and not exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'backup' and p.polcmd = 'r')
     order by 1`
  )
  const writing = await superuser.query("select 1 from pg_policy where polname = 'backup' and polcmd <> 'r'")

  // Their Immich API keys stay on the server they were stored on.
  assert.deepEqual(rows, [{ name: "photos" }])
  assert.equal(writing.rowCount, 0)
})

test("no table counts with a sequence, which a backup would not hold", async () => {
  const { rows } = await superuser.query(
    "select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'S'"
  )
  assert.deepEqual(rows, [])
})
