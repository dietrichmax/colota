import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { type TestContext, test } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { gzipSync } from "node:zlib"
import { BackupJobs } from "../src/backups/backupJobs.ts"
import { listBackups } from "../src/backups/backupList.ts"
import { writeBackup } from "../src/backups/writeBackup.ts"
import { countSessionRead } from "../src/http/limits.ts"
import { loginKey } from "./loginKey.ts"
import { anna, makeBlock, start, TODAY } from "./phone.ts"

/** A server backing up into a new folder, or into `folder` below it, which the test may leave missing. */
async function backingUp(t: TestContext, folder?: string) {
  const root = await mkdtemp(join(tmpdir(), "colota-backup-routes-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = folder ? join(root, folder) : root
  const server = await start(t, { COLOTA_BACKUP_DIR: dir })
  const as = (method: "GET" | "POST" | "PUT", url: string, payload?: object, session = server.session) =>
    server.app.inject({ method, url, payload, cookies: { "__Host-session": session } })
  const restore = (name: string, password = anna.password) => as("POST", "/api/backups/restore", { name, password })
  const schedule = (payload: object) => as("PUT", "/api/backups/schedule", { password: anna.password, ...payload })
  /** Asks until the backup by hand or the restore has ended, as the browser does. */
  const ended = async (job: "backup" | "restore") => {
    let refused = 0
    for (;;) {
      const res = await as("GET", "/api/backups")
      // A request can deadlock with a restore's locks and answer 500; the browser asks again too.
      if (job === "restore" && res.statusCode === 500 && ++refused <= 5) {
        await sleep(20)
        continue
      }
      assert.equal(res.statusCode, 200, res.body)
      const state = res.json()[job]
      if (state?.state !== "running") return state
      await sleep(20)
    }
  }
  return { ...server, dir, as, restore, schedule, ended }
}

test("an admin sees the backups with their kind, the schedule and this server", async (t) => {
  const { as, dir, pool } = await backingUp(t)
  const scheduled = basename(await writeBackup(pool, dir, "scheduled"))
  await writeFile(join(dir, "notes.backup"), "")

  const res = await as("GET", "/api/backups")

  assert.equal(res.statusCode, 200)
  const body = res.json()
  assert.equal(body.dir, dir)
  assert.deepEqual([body.every, body.weekday, body.hour, body.kept], ["day", 0, 3, 14])
  assert.equal(body.timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone)
  assert.equal(body.problem, null)
  assert.deepEqual(
    body.files.map(({ name, kind, problem }: Record<string, string>) => ({ name, kind, problem })),
    [
      { name: "notes.backup", kind: undefined, problem: "The backup is cut off or damaged" },
      { name: scheduled, kind: "scheduled", problem: undefined }
    ]
  )
  assert.equal(body.server.users, 1)
  assert.ok(body.server.database > 0 && body.server.memory > 0)
  assert.ok(Date.parse(body.server.startedAt) <= Date.now())
  assert.deepEqual([body.lastFailure, body.backup, body.restore], [null, null, null])
})

test("Back up now makes a backup by hand in the background, one at a time", async (t) => {
  const { as, dir, ended, superuser } = await backingUp(t)
  // A restore holding the backup lock keeps the first backup running while the second is asked for.
  const restoring = await superuser.connect()
  await restoring.query("select pg_advisory_lock(hashtext('colota backups'))")

  assert.equal((await as("POST", "/api/backups")).statusCode, 202)
  assert.equal((await as("POST", "/api/backups")).statusCode, 409)
  assert.equal((await as("GET", "/api/backups")).json().backup.state, "running")
  await restoring.query("select pg_advisory_unlock(hashtext('colota backups'))")
  restoring.release()

  assert.equal(await ended("backup"), null)
  assert.deepEqual(
    (await listBackups(dir)).map((file) => "kind" in file && file.kind),
    ["by-hand"]
  )
})

test("a backup by hand that fails says why", async (t) => {
  const { as, ended } = await backingUp(t, "missing")

  assert.equal((await as("POST", "/api/backups")).statusCode, 202)
  const backup = await ended("backup")

  assert.equal(backup.state, "failed")
  assert.match(backup.message, /Can't write to .+missing\. Mount a folder there/)
})

test("an admin sets how often and when the scheduled backup runs and how many stay, with the password", async (t) => {
  const { as, schedule } = await backingUp(t)
  const weekly = { every: "week", weekday: 6, hour: 22, kept: 30 }

  assert.equal((await schedule({ ...weekly, password: loginKey("not the password") })).statusCode, 403)
  assert.equal((await schedule(weekly)).statusCode, 204)
  const { every, weekday, hour, kept } = (await as("GET", "/api/backups")).json()
  assert.deepEqual({ every, weekday, hour, kept }, weekly)

  for (const wrong of [
    { ...weekly, every: "month" },
    { ...weekly, weekday: 7 },
    { ...weekly, hour: 24 },
    { ...weekly, kept: 0 },
    { ...weekly, kept: 366 },
    { ...weekly, hour: 3.5 },
    { every: "day", hour: 3, kept: 14 },
    { ...weekly, password: undefined }
  ]) {
    assert.equal((await schedule(wrong)).statusCode, 400, JSON.stringify(wrong))
  }
})

test("a missing backup folder shows what to mount instead of failing the page", async (t) => {
  const { as } = await backingUp(t, "missing")

  const res = await as("GET", "/api/backups")

  assert.equal(res.statusCode, 200)
  assert.match(res.json().problem, /Can't write to .+missing\. Mount a folder there/)
})

test("only admins see, make, schedule or restore backups, since a backup holds every account", async (t) => {
  const { as, dir, pool, app } = await backingUp(t)
  const name = basename(await writeBackup(pool, dir, "scheduled"))
  const { token } = (await as("POST", "/api/invites")).json()
  const ben = { name: "Ben", email: "ben@example.com", password: loginKey("another long password") }
  const accepted = await app.inject({ method: "POST", url: "/api/invites/accept", payload: { token, ...ben } })
  const bensSession = accepted.cookies.find((cookie) => cookie.name === "__Host-session")!.value

  assert.equal((await as("GET", "/api/backups", undefined, bensSession)).statusCode, 403)
  assert.equal((await as("POST", "/api/backups", undefined, bensSession)).statusCode, 403)
  const schedule = { every: "day", weekday: 0, hour: 4, kept: 1, password: ben.password }
  assert.equal((await as("PUT", "/api/backups/schedule", schedule, bensSession)).statusCode, 403)
  const restore = await as("POST", "/api/backups/restore", { name, password: ben.password }, bensSession)
  assert.equal(restore.statusCode, 403)
})

test("a restore from the browser asks the password and brings back the state of the backup", async (t) => {
  const { dir, pool, restore, ended, results, phone, superuser } = await backingUp(t)
  assert.deepEqual(await results([makeBlock(phone, { day: TODAY - 1 })]), ["stored"])
  const name = basename(await writeBackup(pool, dir, "scheduled"))
  assert.deepEqual(await results([makeBlock(phone, { day: TODAY })]), ["stored"])

  assert.equal((await restore(name, loginKey("not the password"))).statusCode, 403)
  assert.equal((await restore("other.backup")).statusCode, 404)
  assert.equal((await restore("../outside.backup")).statusCode, 404)
  const older = { colota: "backup", format: 1, server: "0.0.1", createdAt: new Date().toISOString(), kind: "scheduled" }
  const layout = { migrations: 1, schema: "the hash of other migrations", tables: [] }
  await writeFile(join(dir, "older.backup"), gzipSync(`${JSON.stringify({ ...older, ...layout })}\n`))
  assert.equal((await restore("older.backup")).statusCode, 404)
  assert.equal((await restore(name)).statusCode, 202)
  const done = await ended("restore")

  assert.equal(done.state, "done", done.message)
  assert.equal(done.name, name)
  assert.equal((await superuser.query("select 1 from blocks")).rowCount, 1)
  const saved = (await listBackups(dir)).find((file) => file.name === done.saved)!
  assert.equal("kind" in saved && saved.kind, "before-restore")
})

test("a second restore is refused while one runs, and a failed one says why", async (t) => {
  const { dir, pool, restore, ended } = await backingUp(t)
  const name = basename(await writeBackup(pool, dir, "scheduled"))
  const bytes = await readFile(join(dir, name))
  await writeFile(join(dir, "cut.backup"), bytes.subarray(0, bytes.length - 20))

  // A request during a restore waits for its locks, so the guard is checked on the jobs themselves.
  const jobs = new BackupJobs(pool, dir)
  assert.equal(jobs.startRestore(name), true)
  assert.equal(jobs.startRestore(name), false)
  while (jobs.restore!.state === "running") await sleep(20)
  assert.equal(jobs.restore!.state, "done")

  assert.equal((await restore("cut.backup")).statusCode, 202)
  const failed = await ended("restore")
  assert.deepEqual([failed.state, failed.message], ["failed", "The backup is cut off or damaged"])
})

test("reading and making backups count as session reads, and wrong passwords for a restore or the schedule count like wrong logins", async (t) => {
  const { as, dir, pool, restore, schedule, superuser } = await backingUp(t)
  const name = basename(await writeBackup(pool, dir, "scheduled"))
  const daily = { every: "day", weekday: 0, hour: 4, kept: 1 }

  for (let i = 0; i < 5; i++) assert.equal((await restore(name, loginKey(`guess ${i}`))).statusCode, 403)
  for (let i = 5; i < 10; i++) {
    assert.equal((await schedule({ ...daily, password: loginKey(`guess ${i}`) })).statusCode, 403)
  }
  assert.equal((await restore(name)).statusCode, 429)
  assert.equal((await schedule(daily)).statusCode, 429)

  const { rows } = await superuser.query("select id from users where email = $1", [anna.email])
  await assert.rejects(async () => {
    for (;;) await countSessionRead(pool, rows[0].id)
  })
  assert.equal((await as("GET", "/api/backups")).statusCode, 429)
  assert.equal((await as("POST", "/api/backups")).statusCode, 429)
})
