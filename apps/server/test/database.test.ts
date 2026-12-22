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

async function createHousehold(householdName: string): Promise<string> {
  const id = randomUUID()
  await inHousehold(pool, id, (client) =>
    client.query("insert into households (id, name) values ($1, $2)", [id, householdName])
  )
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
  const a = await createHousehold("A")
  const b = await createHousehold("B")

  const seen = await inHousehold(pool, a, (client) => client.query("select id from households"))
  const changed = await inHousehold(pool, a, (client) => client.query("update households set name = 'changed'"))
  const other = await inHousehold(pool, b, (client) => client.query("select name from households"))

  assert.deepEqual(seen.rows, [{ id: a }])
  assert.equal(changed.rowCount, 1)
  assert.deepEqual(other.rows, [{ name: "B" }])
})

test("a household cannot add a row to another household", async () => {
  const a = await createHousehold("A")
  const id = randomUUID()

  await assert.rejects(
    inHousehold(pool, a, (client) => client.query("insert into households (id, name) values ($1, 'B')", [id])),
    /row-level security/
  )
})

test("no household is visible outside its transaction, even on a connection that was used for one", async (t) => {
  const single = new pg.Pool({ connectionString: url, max: 1 })
  t.after(() => single.end())
  const a = await createHousehold("A")

  const inside = await inHousehold(single, a, (client) => client.query("select id from households"))
  const outside = await single.query("select id from households")

  assert.equal(inside.rowCount, 1)
  assert.equal(outside.rowCount, 0)
})

test("nothing is saved when the work fails halfway", async () => {
  const id = randomUUID()

  await assert.rejects(
    inHousehold(pool, id, async (client) => {
      await client.query("insert into households (id, name) values ($1, 'A')", [id])
      throw new Error("failed halfway")
    }),
    /failed halfway/
  )

  const { rowCount } = await inHousehold(pool, id, (client) => client.query("select 1 from households"))
  assert.equal(rowCount, 0)
})

test("the server keeps working after it loses a connection in the middle of a transaction", async () => {
  const id = await createHousehold("A")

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

test("a backup reads every table with row-level security and writes none", async () => {
  const { rows } = await superuser.query<{ name: string }>(
    `select c.relname as name from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relrowsecurity
       and not exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'backup' and p.polcmd = 'r')
     order by 1`
  )
  const writing = await superuser.query("select 1 from pg_policy where polname = 'backup' and polcmd <> 'r'")

  assert.deepEqual(rows, [])
  assert.equal(writing.rowCount, 0)
})

test("no table counts with a sequence, which a backup would not hold", async () => {
  const { rows } = await superuser.query(
    "select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'S'"
  )
  assert.deepEqual(rows, [])
})
