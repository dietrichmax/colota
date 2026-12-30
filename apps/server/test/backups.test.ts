import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type TestContext, test } from "node:test"
import { gunzipSync, gzipSync } from "node:zlib"
import type { Pool } from "pg"
import { runAdminCommand, USAGE } from "../src/adminCommand.ts"
import { buildApp } from "../src/app.ts"
import { type BackupHeader, readHeader } from "../src/backups/backupFile.ts"
import { restoreBackup } from "../src/backups/restoreBackup.ts"
import { writeBackup } from "../src/backups/writeBackup.ts"
import { migrate, setScope } from "../src/db/database.ts"
import { migrations } from "../src/db/migrations.ts"
import { readSettings } from "../src/settings.ts"
import { createDatabase } from "./database.ts"
import { makeBlock, start, TODAY, waitingFor } from "./phone.ts"
import { wholeHistory } from "./wholeHistory.ts"

async function backupDir(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "colota-backups-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

/**
 * Every row of every table but `attempts` and `migrations`, as JSON in a fixed order, and which tables force row-level
 * security. The tables come from the catalog, not `backupTables`, so a table the backup leaves out shows.
 */
async function everyRow(superuser: Pool) {
  const client = await superuser.connect()
  try {
    const tables = new Map<string, string[]>()
    const { rows: names } = await client.query<{ name: string }>(
      `select relname as name from pg_class where relnamespace = 'public'::regnamespace
       and relkind in ('r', 'p') and relname not in ('attempts', 'migrations')`
    )
    for (const { name } of names) {
      // The restore ID is the one value a restore doesn't bring back.
      const { rows } = await client.query<{ row: string }>(
        `select (to_jsonb(t) - 'restore_id')::text as row from "${name}" t order by 1`
      )
      tables.set(
        name,
        rows.map(({ row }) => row)
      )
    }
    const { rows: forced } = await client.query(
      `select relname, relforcerowsecurity from pg_class
       where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1`
    )
    return { tables, forced }
  } finally {
    client.release()
  }
}

test("a backup brings every row back on an empty server, where its sessions and phones go on working", async (t) => {
  const { server, next, nextToken } = await wholeHistory(t)
  // More rows than one fetch and blocks past one insert, so both sides work in several parts.
  const singles = Array.from({ length: 40 }, (_, i) => makeBlock(next, { day: TODAY - 3, first: i + 1 }))
  assert.ok((await server.results(singles, nextToken)).every((result) => result === "stored"))
  for (const day of [TODAY - 9, TODAY - 8, TODAY - 7, TODAY - 6]) {
    const big = makeBlock(next, { day, size: 1_500_000 })
    assert.deepEqual(await server.results([big], nextToken), ["stored"])
  }
  const dir = await backupDir(t)

  const file = await writeBackup(server.pool, dir, "by-hand")
  const target = await createDatabase()
  t.after(target.drop)
  await migrate(target.pool)
  const { header } = await restoreBackup(target.pool, file)

  assert.match(file, /\/colota-\d{4}-\d\d-\d\d-\d{6}-\d{3}\.backup$/)
  const { mode, size } = await stat(file)
  // It holds the wrapped seeds, so no other user of the machine may read it.
  assert.equal(mode & 0o777, 0o600)
  assert.ok(size > 6_000_000, `${size}`)
  const source = await everyRow(server.superuser)
  for (const { name, rows } of header.tables) assert.equal(rows, source.tables.get(name)!.length, name)
  assert.ok(!header.tables.some(({ name }) => name === "photos"))
  assert.ok(source.tables.get("photos")!.length)
  assert.ok(source.tables.get("photo_choices")!.length)
  // A restore ends the live links and empties the trash, and no Immich API key leaves the server it was stored on.
  for (const name of ["live_links", "live_blocks", "photos", "trash"]) source.tables.set(name, [])
  assert.deepEqual(await everyRow(target.superuser), source)
  assert.ok(header.tables.find(({ name }) => name === "blocks")!.rows > 40)

  const app = buildApp(target.pool)
  t.after(() => app.close())
  const me = await app.inject({ url: "/api/me", cookies: { "__Host-session": server.session } })
  assert.equal(me.statusCode, 200)
  const account = await app.inject({ url: "/v1/account", headers: { authorization: `Bearer ${nextToken}` } })
  assert.equal(account.statusCode, 200)
})

test("a restore over a running server puts back the state of the backup and drops what came after it", async (t) => {
  const server = await start(t)
  assert.deepEqual(await server.results([makeBlock(server.phone, { day: TODAY - 1 })]), ["stored"])
  const file = await writeBackup(server.pool, await backupDir(t), "by-hand")
  const before = await everyRow(server.superuser)

  assert.deepEqual(await server.results([makeBlock(server.phone, { day: TODAY })]), ["stored"])
  const deleted = await server.app.inject({
    method: "POST",
    url: "/v1/deletions",
    headers: { authorization: `Bearer ${server.token}` },
    payload: { from: TODAY - 1, to: TODAY - 1 }
  })
  assert.equal(deleted.statusCode, 200)
  const secondPhone = await server.pairPhone("Second phone")
  assert.notDeepEqual(await everyRow(server.superuser), before)

  await restoreBackup(server.pool, file)

  assert.deepEqual(await everyRow(server.superuser), before)
  const days = await server.app.inject({
    url: `/v1/days?from=${TODAY - 1}&to=${TODAY}`,
    headers: { authorization: `Bearer ${server.token}` }
  })
  assert.deepEqual(
    days.json().days.map(({ day }: { day: number }) => day),
    [TODAY - 1]
  )
  const removed = await server.app.inject({ url: "/v1/device", headers: { authorization: `Bearer ${secondPhone}` } })
  assert.equal(removed.statusCode, 401)
})

test("a restore in place deletes every photos list, so no Immich API key stays behind", async (t) => {
  const server = await start(t)
  const stored = await server.app.inject({
    method: "PUT",
    url: "/api/photos",
    cookies: { "__Host-session": server.session },
    payload: { version: 0, photos: randomBytes(1052).toString("base64") }
  })
  assert.equal(stored.statusCode, 200)
  const file = await writeBackup(server.pool, await backupDir(t), "by-hand")

  await restoreBackup(server.pool, file)

  assert.equal((await server.superuser.query("select from photos")).rowCount, 0)
  const me = await server.app.inject({ url: "/api/me", cookies: { "__Host-session": server.session } })
  assert.equal(me.statusCode, 200)
})

test("every restore gives the server a new restore ID, also a backup restored twice, so phones know to check their days", async (t) => {
  const server = await start(t)
  const restoreId = async () =>
    (await server.app.inject({ url: "/v1/account", headers: { authorization: `Bearer ${server.token}` } })).json()
      .restoreId as string
  const first = await restoreId()
  const file = await writeBackup(server.pool, await backupDir(t), "by-hand")
  assert.equal(await restoreId(), first)

  await restoreBackup(server.pool, file)
  const second = await restoreId()
  await restoreBackup(server.pool, file)
  const third = await restoreId()

  assert.equal(new Set([first, second, third]).size, 3)
})

test("a backup of another layout, cut off, with a row missing or added, or no backup at all changes nothing", async (t) => {
  const server = await start(t)
  assert.deepEqual(await server.results([makeBlock(server.phone)]), ["stored"])
  const dir = await backupDir(t)
  const file = await writeBackup(server.pool, dir, "by-hand")
  // A block the backup lacks, so a restore that went through shows.
  assert.deepEqual(await server.results([makeBlock(server.phone, { day: TODAY - 1 })]), ["stored"])
  const raw = await readFile(file)
  const lines = gunzipSync(raw).toString().split("\n").slice(0, -1)
  const header = JSON.parse(lines[0])
  const joined = (list: string[]) => gzipSync(`${list.join("\n")}\n`)
  const otherColumns = header.tables.map((table: { columns: string[] }, i: number) =>
    i ? table : { ...table, columns: [...table.columns, "added"] }
  )
  const before = await everyRow(server.superuser)
  const restoreId = async () => (await server.superuser.query("select restore_id from setup")).rows[0].restore_id
  const id = await restoreId()

  for (const [name, bytes, message] of [
    ["other schema", joined([JSON.stringify({ ...header, schema: "0".repeat(64) }), ...lines.slice(1)]), /layout/],
    ["other columns", joined([JSON.stringify({ ...header, tables: otherColumns }), ...lines.slice(1)]), /layout/],
    ["other format", joined([JSON.stringify({ ...header, format: 2 }), ...lines.slice(1)]), /format 2/],
    ["cut off", raw.subarray(0, Math.floor(raw.length / 2)), /cut off or damaged/],
    ["row missing", joined(lines.slice(0, -1)), /cut off or damaged/],
    ["row added", joined([...lines, lines.at(-1)!]), /cut off or damaged/],
    ["not a backup", joined(['{"colota":"export"}']), /not a Colota Server backup/],
    ["no count", joined([JSON.stringify({ ...header, tables: [{ name: "users" }] })]), /not a Colota Server backup/],
    ["not gzip", Buffer.from("colota"), /cut off or damaged/]
  ] as const) {
    const path = join(dir, `${name}.backup`)
    await writeFile(path, bytes)
    await assert.rejects(restoreBackup(server.pool, path), message, name)
    assert.deepEqual(await everyRow(server.superuser), before, name)
    assert.equal(await restoreId(), id, name)
  }
})

test("a backup that starts during a restore waits for it and holds what it brought back", async (t) => {
  const server = await start(t)
  assert.deepEqual(await server.results([makeBlock(server.phone, { day: TODAY - 1 })]), ["stored"])
  const dir = await backupDir(t)
  const file = await writeBackup(server.pool, dir, "by-hand")
  assert.deepEqual(await server.results([makeBlock(server.phone, { day: TODAY })]), ["stored"])

  // A reader of the blocks keeps the restore waiting after it took the backup lock.
  const reader = await server.superuser.connect()
  let restored: ReturnType<typeof restoreBackup> | undefined
  let backedUp: ReturnType<typeof writeBackup> | undefined
  try {
    await reader.query("begin")
    await reader.query("lock table blocks in access share mode")
    restored = restoreBackup(server.pool, file)
    await waitingFor(server.superuser, "lock table%")
    backedUp = writeBackup(server.pool, dir, "by-hand")
    await waitingFor(server.superuser, "%pg_advisory_lock%")
  } finally {
    await reader.query("commit")
    reader.release()
  }
  await restored

  const [line] = gunzipSync(await readFile(await backedUp!))
    .toString()
    .split("\n")
  const { tables } = JSON.parse(line) as BackupHeader
  assert.equal(tables.find(({ name }) => name === "blocks")!.rows, 1)
})

test("a restore that deadlocks with an upload starts again and goes through", async (t) => {
  const server = await start(t)
  assert.deepEqual(await server.results([makeBlock(server.phone, { day: TODAY - 1 })]), ["stored"])
  const file = await writeBackup(server.pool, await backupDir(t), "by-hand")
  const before = await everyRow(server.superuser)
  const { rows } = await server.superuser.query("select user_id, household_id from devices")
  const [{ user_id: userId, household_id: householdId }] = rows

  // In an upload's order: the account's row, then the user's row through a new block's foreign key.
  const upload = await server.pool.connect()
  let restored: ReturnType<typeof restoreBackup> | undefined
  try {
    await upload.query("begin")
    await setScope(upload, "household_id", householdId)
    await upload.query("select 1 from account_keys where user_id = $1 for update", [userId])
    restored = restoreBackup(server.pool, file)
    await waitingFor(server.superuser, "lock table%")
    // The restore waited first, so the deadlock check ends the restore's try and the upload goes on.
    await upload.query(
      `insert into blocks (user_id, household_id, day, device_identity, series, first, last, hash, block)
       values ($1, $2, 1, '\\x00', '\\x00', 1, 1, '\\x01', '\\x02')`,
      [userId, householdId]
    )
  } finally {
    await upload.query("commit")
    upload.release()
  }
  await restored

  assert.deepEqual(await everyRow(server.superuser), before)
})

test("a request whose snapshot began before a restore still reads the rows from before it", async (t) => {
  const server = await start(t)
  assert.deepEqual(await server.results([makeBlock(server.phone, { day: TODAY - 1 })]), ["stored"])
  const file = await writeBackup(server.pool, await backupDir(t), "by-hand")
  assert.deepEqual(await server.results([makeBlock(server.phone, { day: TODAY })]), ["stored"])
  const { rows } = await server.superuser.query("select household_id from users")

  const reader = await server.pool.connect()
  try {
    await reader.query("begin isolation level repeatable read read only")
    await setScope(reader, "household_id", rows[0].household_id)
    await restoreBackup(server.pool, file)
    assert.equal((await reader.query("select 1 from blocks")).rowCount, 2)
    assert.equal((await reader.query("select 1 from account_keys")).rowCount, 1)
  } finally {
    await reader.query("commit")
    reader.release()
  }
  assert.equal((await server.superuser.query("select 1 from blocks")).rowCount, 1)
})

test("a backup whose connection drops on the way leaves no file behind", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  const dropping = {
    connect: async () => {
      const client = await server.pool.connect()
      const query = client.query.bind(client) as (sql: string, values?: unknown[]) => Promise<unknown>
      Object.assign(client, {
        query: (sql: string, values?: unknown[]) =>
          sql.startsWith("fetch") ? Promise.reject(new Error("Connection lost")) : query(sql, values)
      })
      return client
    }
  } as unknown as Pool

  await assert.rejects(writeBackup(dropping, dir, "by-hand"), /Connection lost/)
  assert.deepEqual(await readdir(dir), [])
})

test("a server without a setup has nothing to back up", async (t) => {
  const db = await createDatabase()
  t.after(db.drop)
  await migrate(db.pool)
  const dir = await backupDir(t)

  await assert.rejects(writeBackup(db.pool, dir, "by-hand"), /nothing to back up/)
  assert.deepEqual(await readdir(dir), [])
})

test("a database the version before left is backed up as that version's, and a later version's is refused", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  await server.superuser.query("update setup set server_version = '0.0.9'")
  await server.superuser.query("delete from migrations where id = (select max(id) from migrations)")

  const older = await readHeader(await writeBackup(server.pool, dir, "by-hand"))

  assert.deepEqual([older.server, older.migrations], ["0.0.9", migrations.length - 1])
  await server.superuser.query("insert into migrations (id) values ($1)", [migrations.length + 1])
  await assert.rejects(
    writeBackup(server.pool, dir, "by-hand"),
    /The database is at version \d+, but this server only knows \d+/
  )
  assert.equal((await readdir(dir)).length, 1)
})

test("the container command backs up and restores, first saving the state it replaces, also into a new database", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  const settings = readSettings({ COLOTA_BACKUP_DIR: dir })
  const run = (pool: Pool, ...args: string[]) => runAdminCommand(pool, args, settings)

  assert.match(await run(server.pool, "backup"), /^Saved \/.+\/colota-[\d-]+\.backup$/)
  const [name] = await readdir(dir)
  const state = await everyRow(server.superuser)
  const empty = await createDatabase()
  t.after(empty.drop)
  assert.match(await run(empty.pool, "restore", name), /^Restored the backup Colota Server [\d.]+ made at /)
  assert.deepEqual(await everyRow(empty.superuser), state)

  assert.deepEqual(await server.results([makeBlock(server.phone)]), ["stored"])
  const changed = await everyRow(server.superuser)
  const [saved, restored] = (await run(server.pool, "restore", join(dir, name))).split("\n")
  assert.match(saved, /^Saved .+ with the state before the restore$/)
  assert.match(restored, /^Restored the backup/)
  assert.deepEqual(await everyRow(server.superuser), state)
  const [newer] = (await readdir(dir)).filter((file) => file !== name)
  await restoreBackup(server.pool, join(dir, newer))
  assert.deepEqual(await everyRow(server.superuser), changed)

  await assert.rejects(run(server.pool, "restore", "missing.backup"), /There is no file .+missing\.backup/)
  await writeFile(join(dir, "copied.backup"), await readFile(join(dir, name)), { mode: 0o200 })
  await assert.rejects(run(server.pool, "restore", "copied.backup"), /Can't read .+copied\.backup\. It has to belong/)
  const unwritable = readSettings({ COLOTA_BACKUP_DIR: join(dir, "missing") })
  await assert.rejects(runAdminCommand(server.pool, ["backup"], unwritable), /Can't write to/)
  for (const args of [["backup", name], ["restore"], ["restore", name, "extra"]]) {
    await assert.rejects(run(server.pool, ...args), { message: USAGE })
  }
})

test("COLOTA_BACKUP_DIR is /backups unless set, where compose mounts the backup folder", () => {
  assert.equal(readSettings({}).backupDir, "/backups")
  assert.equal(readSettings({ COLOTA_BACKUP_DIR: "" }).backupDir, "/backups")
  assert.equal(readSettings({ COLOTA_BACKUP_DIR: "/srv/colota" }).backupDir, "/srv/colota")
})
