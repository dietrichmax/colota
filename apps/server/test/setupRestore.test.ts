import assert from "node:assert/strict"
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { type TestContext, test } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { gzipSync } from "node:zlib"
import { buildApp } from "../src/app.ts"
import { BackupJobs } from "../src/backups/backupJobs.ts"
import { restoreBackup } from "../src/backups/restoreBackup.ts"
import { writeBackup } from "../src/backups/writeBackup.ts"
import { MIGRATIONS_LOCK, migrate } from "../src/db/database.ts"
import { VERSION } from "../src/version.ts"
import { createDatabase } from "./database.ts"
import { anna, makeBlock, start, TODAY, waitingFor } from "./phone.ts"

/** A server with Anna's account and one block, backed up into a folder, and a new server without a setup on it. */
async function moving(t: TestContext, settings: Parameters<typeof buildApp>[1] = {}) {
  const dir = await mkdtemp(join(tmpdir(), "colota-setup-restore-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const old = await start(t)
  assert.deepEqual(await old.results([makeBlock(old.phone, { day: TODAY })]), ["stored"])
  const name = basename(await writeBackup(old.pool, dir, "scheduled"))

  const db = await createDatabase()
  t.after(db.drop)
  await migrate(db.pool)
  const jobs = new BackupJobs(db.pool, dir)
  const app = buildApp(db.pool, { ...settings, COLOTA_BACKUP_DIR: dir }, undefined, undefined, jobs)
  t.after(() => app.close())
  const post = (url: string, payload: object, remoteAddress = "192.0.2.1") =>
    app.inject({ method: "POST", url, payload, remoteAddress })
  const status = async () => (await app.inject("/api/setup")).json()
  const restored = async () => {
    while (jobs.restore?.state === "running") await sleep(20)
    return jobs.restore!
  }
  return { ...db, dir, name, jobs, post, status, restored }
}

test("a new server restores a backup from its folder in place of the setup, and its accounts sign in as before", async (t) => {
  const { post, name, status, restored, superuser } = await moving(t)

  const list = await post("/api/setup/backups", {})
  assert.equal(list.statusCode, 200)
  const { files, problem, restore } = list.json()
  assert.deepEqual(
    files.map(({ name, kind }: Record<string, string>) => ({ name, kind })),
    [{ name, kind: "scheduled" }]
  )
  assert.deepEqual([problem, restore], [null, null])
  const started = await post("/api/setup/restore", { name })
  const done = await restored()

  assert.equal(started.statusCode, 202)
  // The backup's accounts sign in themselves, so whoever restores it gets no session.
  assert.equal(started.headers["set-cookie"], undefined)

  assert.equal(done.state, "done", "message" in done ? done.message : "")
  assert.deepEqual(await status(), { needed: false, needsToken: false, resetByMail: false })
  assert.equal((await superuser.query("select 1 from blocks")).rowCount, 1)
  assert.equal((await post("/api/login", { email: anna.email, password: anna.password })).statusCode, 204)
  // Once set up, the folder's backups are an admin's to see and restore.
  assert.equal((await post("/api/setup/backups", {})).statusCode, 409)
  assert.equal((await post("/api/setup/restore", { name })).statusCode, 409)
})

test("with a setup token, only someone who has it lists or restores the backups, and guessing it counts per network", async (t) => {
  const token = "only-the-owner-knows"
  const { post, name, restored } = await moving(t, { COLOTA_SETUP_TOKEN: token })

  const without = await post("/api/setup/backups", {})
  assert.equal(without.statusCode, 403)
  assert.ok(!without.body.includes(name))
  assert.equal((await post("/api/setup/restore", { name })).statusCode, 403)
  for (let i = 0; i < 28; i++) assert.equal((await post("/api/setup/backups", { token: `guess ${i}` })).statusCode, 403)
  assert.equal((await post("/api/setup/backups", { token })).statusCode, 429)
  assert.equal((await post("/api/setup/restore", { name, token })).statusCode, 429)

  assert.equal((await post("/api/setup/backups", { token }, "192.0.2.2")).statusCode, 200)
  assert.equal((await post("/api/setup/restore", { name, token }, "192.0.2.2")).statusCode, 202)
  assert.equal((await restored()).state, "done")
})

test("only a backup the folder lists and this version can restore is restored from the setup", async (t) => {
  const { post, dir, name, jobs } = await moving(t)
  const bytes = await readFile(join(dir, name))
  await writeFile(join(dir, "cut.backup"), bytes.subarray(0, 40))
  const later = { colota: "backup", format: 1, server: "9.0.0", createdAt: new Date().toISOString(), kind: "scheduled" }
  const layout = { migrations: 1, schema: "the hash of other migrations", tables: [] }
  await writeFile(join(dir, "later.backup"), gzipSync(`${JSON.stringify({ ...later, ...layout })}\n`))

  const { files } = (await post("/api/setup/backups", {})).json()

  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
  assert.deepEqual(
    files
      .map(({ name, restoreWith, problem }: Record<string, string>) => ({ name, restoreWith, problem }))
      .sort(byName),
    [
      { name, restoreWith: undefined, problem: undefined },
      { name: "cut.backup", restoreWith: undefined, problem: "The backup is cut off or damaged" },
      { name: "later.backup", restoreWith: "9.0.0", problem: undefined }
    ]
  )
  for (const other of ["later.backup", "cut.backup", "other.backup", `../${basename(dir)}/${name}`]) {
    assert.equal((await post("/api/setup/restore", { name: other })).statusCode, 404, other)
  }
  assert.equal(jobs.restore, undefined)
})

test("a restore from the setup leaves a server alone that was set up while it waited for its locks, and the status says it failed", async (t) => {
  const { pool, superuser, post, dir, name, jobs, status, restored } = await moving(t)
  // The restore takes this lock before it looks at the tables, so holding it lets a setup in between.
  const holder = await superuser.connect()
  await holder.query(`select pg_advisory_lock(${MIGRATIONS_LOCK})`)
  const direct = restoreBackup(pool, join(dir, name), { fromSetup: true }).then(
    () => null,
    (error: Error) => error
  )
  await waitingFor(superuser, "%pg_advisory_xact_lock%")
  assert.equal((await post("/api/setup", { ...anna, email: "ben@example.com" })).statusCode, 204)
  await holder.query(`select pg_advisory_unlock(${MIGRATIONS_LOCK})`)
  holder.release()

  assert.equal((await direct)?.message, "This server is already set up")
  assert.equal(jobs.startRestore(name, { fromSetup: true }), true)
  const failed = await restored()
  assert.deepEqual([failed.state, "message" in failed && failed.message], ["failed", "This server is already set up"])
  // Set up, but the page that started the restore must not read that as its backup restored.
  assert.deepEqual(await status(), { needed: false, needsToken: false, resetByMail: false, restore: "failed" })
  assert.equal((await superuser.query("select 1 from blocks")).rowCount, 0)
  assert.deepEqual((await superuser.query("select email from users")).rows, [{ email: "ben@example.com" }])
  // Nothing was there to save first.
  assert.deepEqual(await readdir(dir), [name])
})

test("while an admin restores a set-up server, the status says it is set up without waiting for the restore's locks", async (t) => {
  const { superuser, post, name, jobs, status, restored } = await moving(t)
  assert.equal((await post("/api/setup", anna)).statusCode, 204)
  const holder = await superuser.connect()
  await holder.query("begin")
  await holder.query("lock table households in access share mode")

  assert.equal(jobs.startRestore(name), true)
  await waitingFor(superuser, "lock table%")
  const during = await status()
  await holder.query("commit")
  holder.release()

  assert.deepEqual(during, { needed: false, needsToken: false, resetByMail: false })
  assert.equal((await restored()).state, "done")
})

test("while a restore from the setup runs, the status says so without waiting for its locks, and nothing else starts", async (t) => {
  const { superuser, post, name, status, restored } = await moving(t)
  const holder = await superuser.connect()
  await holder.query("begin")
  await holder.query("lock table households in access share mode")

  assert.equal((await post("/api/setup/restore", { name })).statusCode, 202)
  await waitingFor(superuser, "lock table%")
  const during = [
    await status(),
    (await post("/api/setup", anna)).statusCode,
    (await post("/api/setup/backups", {})).statusCode,
    (await post("/api/setup/restore", { name })).statusCode
  ]
  await holder.query("commit")
  holder.release()

  assert.deepEqual(during, [{ needed: true, needsToken: false, version: VERSION, restore: "running" }, 409, 409, 409])
  assert.equal((await restored()).state, "done")
})

test("a failed restore from the setup shows as failed in the status, says why to whoever may list the backups and leaves the setup open", async (t) => {
  const { post, dir, name, status, restored } = await moving(t)
  const bytes = await readFile(join(dir, name))
  await writeFile(join(dir, name), bytes.subarray(0, bytes.length - 20))

  assert.equal((await post("/api/setup/restore", { name })).statusCode, 202)
  await restored()

  assert.deepEqual(await status(), { needed: true, needsToken: false, version: VERSION, restore: "failed" })
  const { restore } = (await post("/api/setup/backups", {})).json()
  assert.deepEqual([restore.name, restore.state, restore.message], [name, "failed", "The backup is cut off or damaged"])
  assert.equal((await post("/api/setup", anna)).statusCode, 204)
})
