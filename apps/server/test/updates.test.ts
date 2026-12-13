import assert from "node:assert/strict"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type TestContext, test } from "node:test"
import type { Pool } from "pg"
import { runAdminCommand } from "../src/adminCommand.ts"
import { readHeader, schemaHash } from "../src/backups/backupFile.ts"
import { listBackups } from "../src/backups/backupList.ts"
import { backUpBeforeUpdate } from "../src/backups/beforeUpdate.ts"
import { restoreBackup } from "../src/backups/restoreBackup.ts"
import { writeBackup } from "../src/backups/writeBackup.ts"
import { inHouseholdSnapshot, migrate } from "../src/db/database.ts"
import { migrations } from "../src/db/migrations.ts"
import { readSettings } from "../src/settings.ts"
import { VERSION } from "../src/version.ts"
import { createDatabase } from "./database.ts"
import { makeBlock, start, TODAY, waitingFor } from "./phone.ts"

async function backupDir(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "colota-updates-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

/** This server's steps plus one, as the next version would have them, until the test ends or `back` runs. */
function nextVersion(t: TestContext) {
  migrations.push("alter table setup add column test_step int not null default 7")
  let back = () => {
    migrations.pop()
    back = () => {}
  }
  t.after(() => back())
  return () => back()
}

const update = (pool: Pool, dir: string) => migrate(pool, () => backUpBeforeUpdate(pool, dir))

async function stateOf(superuser: Pool) {
  const { rows } = await superuser.query<{ version: number; blocks: number; server: string }>(
    `select (select max(id) from migrations) as version, (select count(*)::int from blocks) as blocks,
       (select server_version from setup) as server`
  )
  return rows[0]
}

/** What the steps made: tables, columns, row-level security, policies, indexes and constraints. */
async function catalogOf(superuser: Pool) {
  const queries = [
    `select relname, relpersistence, relrowsecurity, relforcerowsecurity from pg_class
       where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') order by relname`,
    `select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns
       where table_schema = 'public' order by table_name, column_name`,
    `select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies
       where schemaname = 'public' order by tablename, policyname`,
    "select indexdef from pg_indexes where schemaname = 'public' order by indexdef",
    `select conrelid::regclass::text as tab, conname, pg_get_constraintdef(oid) as def from pg_constraint
       where connamespace = 'public'::regnamespace order by tab, conname`
  ]
  return Promise.all(queries.map(async (sql) => (await superuser.query(sql)).rows))
}

/** Holds `table` until the returned function runs, so a restore that needs it waits there. */
async function holding(superuser: Pool, table: string) {
  const client = await superuser.connect()
  await client.query("begin")
  await client.query(`lock table ${table} in access share mode`)
  let done = false
  return async () => {
    if (done) return
    done = true
    await client.query("commit")
    client.release()
  }
}

test("the setup records the version it runs, which the backup before the next update names", async (t) => {
  const server = await start(t)

  assert.equal((await stateOf(server.superuser)).server, VERSION)
})

test("an update saves the database under the version before and then runs its steps and records itself", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  await server.superuser.query("update setup set server_version = '0.0.9'")
  const steps = migrations.length
  nextVersion(t)

  await update(server.pool, dir)

  const [file] = await listBackups(dir)
  assert.deepEqual(file, { ...file, kind: "before-update", updateTo: VERSION })
  assert.ok(!("restoreWith" in file))
  const header = await readHeader(join(dir, file.name))
  assert.deepEqual([header.server, header.migrations, header.schema], ["0.0.9", steps, schemaHash(steps)])
  assert.deepEqual(await stateOf(server.superuser), { version: steps + 1, blocks: 0, server: VERSION })
  const { rows } = await server.superuser.query("select test_step from setup")
  assert.equal(rows[0].test_step, 7)
})

test("a failed backup before an update stops the start and leaves the database as the version before left it", async (t) => {
  const server = await start(t)
  const steps = migrations.length
  nextVersion(t)

  await assert.rejects(
    update(server.pool, join(await backupDir(t), "missing")),
    /^Error: Backing up before the update didn't work, so the database stays as it was: Can't write to/
  )

  assert.equal((await stateOf(server.superuser)).version, steps)
  const column = "select 1 from information_schema.columns where table_name = 'setup' and column_name = 'test_step'"
  assert.equal((await server.superuser.query(column)).rowCount, 0)
})

test("a new database and one without a setup update without a backup, since they hold nothing", async (t) => {
  const db = await createDatabase()
  t.after(db.drop)
  const dir = await backupDir(t)

  await update(db.pool, dir)
  nextVersion(t)
  await update(db.pool, dir)

  assert.deepEqual(await readdir(dir), [])
  assert.equal((await stateOf(db.superuser)).version, migrations.length)
})

test("a database from before the server recorded its version is saved as unknown, until the steps are folded into the first", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  const step = migrations.findIndex((sql) => sql.includes("server_version")) + 1
  await server.superuser.query("alter table setup drop column server_version")
  await server.superuser.query("delete from migrations where id >= $1", [step])

  await update(server.pool, dir)

  const [file] = await listBackups(dir)
  const header = await readHeader(join(dir, file.name))
  assert.deepEqual([header.server, header.migrations], ["unknown", step - 1])
  assert.equal((await stateOf(server.superuser)).server, VERSION)
})

test("the updated server restores a backup of the version before into that version's tables, then runs its own steps", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  assert.deepEqual(await server.results([makeBlock(server.phone)]), ["stored"])
  await server.superuser.query("update setup set server_version = '0.0.9'")
  const file = await writeBackup(server.pool, dir, "by-hand")
  nextVersion(t)
  await update(server.pool, dir)
  assert.deepEqual(await server.results([makeBlock(server.phone, { day: TODAY - 1 })]), ["stored"])
  const fresh = await createDatabase()
  t.after(fresh.drop)
  await migrate(fresh.pool)

  const { saved } = await restoreBackup(server.pool, file, { saveIn: dir })

  assert.deepEqual(await stateOf(server.superuser), { version: migrations.length, blocks: 1, server: VERSION })
  assert.equal((await server.superuser.query("select test_step from setup")).rows[0].test_step, 7)
  assert.deepEqual(await catalogOf(server.superuser), await catalogOf(fresh.superuser))
  const before = (await listBackups(dir)).find(({ name }) => saved?.endsWith(name))!
  assert.ok("kind" in before && !before.restoreWith)
  assert.deepEqual(await server.results([makeBlock(server.phone, { day: TODAY - 1 })]), ["stored"])
})

test("a read that begins while an older backup is restored waits for it and reads what it brought back", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  assert.deepEqual(await server.results([makeBlock(server.phone)]), ["stored"])
  const file = await writeBackup(server.pool, dir, "by-hand")
  nextVersion(t)
  await update(server.pool, dir)
  assert.deepEqual(await server.results([makeBlock(server.phone, { day: TODAY - 1 })]), ["stored"])
  const { rows } = await server.superuser.query("select household_id from users")
  const release = await holding(server.superuser, "blocks")
  t.after(release)

  const restoring = restoreBackup(server.pool, file)
  await waitingFor(server.superuser, "lock table%")
  const reading = inHouseholdSnapshot(server.pool, rows[0].household_id, (client) =>
    client.query("select 1 from blocks")
  )
  await waitingFor(server.superuser, "%", 2)
  await release()
  await restoring

  assert.equal((await reading).rowCount, 1)
})

test(
  "an update that starts during a restore waits for it, where each would otherwise wait for the other for good",
  { timeout: 30_000 },
  async (t) => {
    const server = await start(t)
    const dir = await backupDir(t)
    const file = await writeBackup(server.pool, dir, "by-hand")
    const release = await holding(server.superuser, "setup")
    t.after(release)
    const restoring = restoreBackup(server.pool, file)
    await waitingFor(server.superuser, "lock table%")
    nextVersion(t)

    const updating = update(server.pool, dir)
    await waitingFor(server.superuser, "%", 2)
    await release()
    await Promise.all([restoring, updating])

    assert.equal((await stateOf(server.superuser)).version, migrations.length)
    assert.ok((await listBackups(dir)).some((listed) => "kind" in listed && listed.kind === "before-update"))
  }
)

test("the version before restores the backup an update made into an empty database, which is how to go back", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  assert.deepEqual(await server.results([makeBlock(server.phone)]), ["stored"])
  const back = nextVersion(t)
  await update(server.pool, dir)
  const [made] = await readdir(dir)

  back()
  const empty = await createDatabase()
  t.after(empty.drop)
  await migrate(empty.pool)
  await restoreBackup(empty.pool, join(dir, made))

  assert.deepEqual(await stateOf(empty.superuser), { version: migrations.length, blocks: 1, server: VERSION })
})

test("a backup of a later version is listed with that version and refused before it changes anything", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  const back = nextVersion(t)
  await update(server.pool, dir)
  const later = await writeBackup(server.pool, dir, "by-hand")
  back()
  const db = await createDatabase()
  t.after(db.drop)
  await migrate(db.pool)

  const file = (await listBackups(dir)).find(({ name }) => later.endsWith(name))!
  assert.equal("kind" in file && file.restoreWith, VERSION)
  await assert.rejects(restoreBackup(db.pool, later), /a database layout this version doesn't know/)
  assert.deepEqual(await stateOf(db.superuser), { version: migrations.length, blocks: 0, server: null })
})

test("the command's restore on a database the version before left saves it once, before the update", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  const file = await writeBackup(server.pool, dir, "by-hand")
  nextVersion(t)

  const printed = await runAdminCommand(server.pool, ["restore", file], readSettings({ COLOTA_BACKUP_DIR: dir }))

  const [update, restored] = printed.split("\n")
  assert.match(update, /^Saved \/.+\.backup with the state before the update$/)
  assert.match(restored, /^Restored the backup Colota Server /)
  const saved = (await listBackups(dir)).filter(({ name }) => !file.endsWith(name))
  assert.deepEqual(
    saved.map((listed) => "kind" in listed && listed.kind),
    ["before-update"]
  )
  assert.equal((await stateOf(server.superuser)).version, migrations.length)
})

test("the command's restore of a file it can't read leaves a database the version before left as it was", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  const steps = migrations.length
  nextVersion(t)

  await assert.rejects(
    runAdminCommand(server.pool, ["restore", "missing.backup"], readSettings({ COLOTA_BACKUP_DIR: dir })),
    /^Error: There is no file .+missing\.backup$/
  )

  assert.equal((await stateOf(server.superuser)).version, steps)
  assert.deepEqual(await readdir(dir), [])
})
