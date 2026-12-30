import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type TestContext, test } from "node:test"
import { gzipSync } from "node:zlib"
import { gzipLines, schemaHash } from "../src/backups/backupFile.ts"
import { BackupJobs } from "../src/backups/backupJobs.ts"
import { type BackupFile, isScheduled, listBackups } from "../src/backups/backupList.ts"
import { type BackupSchedule, lastBackupTime, readSchedule, storeSchedule } from "../src/backups/backupSchedule.ts"
import { writeBackup } from "../src/backups/writeBackup.ts"
import { migrate } from "../src/db/database.ts"
import { migrations } from "../src/db/migrations.ts"
import { createDatabase } from "./database.ts"
import { start } from "./phone.ts"

async function backupDir(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "colota-scheduled-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

const kindOf = (file: BackupFile) => ("kind" in file ? file.kind : file.problem)
const kinds = async (dir: string) => (await listBackups(dir)).map(kindOf)
/** A local time in December 2026, whose 13th is a Sunday; the jobs take the clock they are given, the files keep the real one. */
const on = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute)
/** A file with only a header, enough for the list; another version's or a wrong clock's by `fields`. */
async function headerOnly(dir: string, name: string, fields: object) {
  const header = { colota: "backup", format: 1, server: "0.1.0", kind: "scheduled", tables: [] }
  await writeFile(
    join(dir, name),
    gzipSync(
      `${JSON.stringify({ ...header, migrations: migrations.length, schema: schemaHash(migrations.length), ...fields })}\n`
    )
  )
}
const daily = (hour: number, kept = 14): BackupSchedule => ({ every: "day", weekday: 0, hour, kept })
const weekly = (weekday: number, hour: number, kept = 14): BackupSchedule => ({ every: "week", weekday, hour, kept })

test("a daily backup is due from its hour on, by the server's clock, so a server that was off then makes it later", () => {
  assert.deepEqual(lastBackupTime(on(13, 2, 59), daily(3)), on(12, 3))
  assert.deepEqual(lastBackupTime(on(13, 3), daily(3)), on(13, 3))
  assert.deepEqual(lastBackupTime(on(13, 23, 59), daily(3)), on(13, 3))
  assert.deepEqual(lastBackupTime(on(13, 23, 59), daily(0)), on(13, 0))
  assert.deepEqual(lastBackupTime(on(13, 22), daily(23)), on(12, 23))
})

test("a weekly backup is due from its weekday's hour on, until the same hour a week later", () => {
  assert.deepEqual(lastBackupTime(on(13, 3), weekly(0, 3)), on(13, 3))
  assert.deepEqual(lastBackupTime(on(13, 2, 59), weekly(0, 3)), on(6, 3))
  assert.deepEqual(lastBackupTime(on(19, 23), weekly(0, 3)), on(13, 3))
  assert.deepEqual(lastBackupTime(on(13, 12), weekly(1, 3)), on(7, 3))
  assert.deepEqual(lastBackupTime(on(14, 3), weekly(1, 3)), on(14, 3))
  // Across the turn of the month and the year.
  assert.deepEqual(lastBackupTime(new Date(2027, 0, 2, 12), weekly(3, 3)), on(30, 3))
})

test("on the day the clocks go forward, an hour that doesn't exist is due at the time that replaces it", (t) => {
  const zone = process.env.TZ
  t.after(() => (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)))
  // In Berlin, Sunday 29 March 2026 goes from 01:59 straight to 03:00.
  process.env.TZ = "Europe/Berlin"

  assert.deepEqual(lastBackupTime(new Date(2026, 2, 29, 1, 30), daily(2)), new Date(2026, 2, 28, 2))
  assert.deepEqual(lastBackupTime(new Date(2026, 2, 29, 3, 30), daily(2)), new Date(2026, 2, 29, 3))
  assert.deepEqual(lastBackupTime(new Date(2026, 2, 30, 1), daily(2)), new Date(2026, 2, 29, 3))
  assert.deepEqual(lastBackupTime(new Date(2026, 2, 30, 1), weekly(0, 2)), new Date(2026, 2, 29, 3))
})

test("the setup starts a daily backup at 03:00 with 14 kept, and a later hour makes the next backup that day", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  const jobs = new BackupJobs(server.pool, dir)
  assert.deepEqual(await readSchedule(server.pool), daily(3))

  await jobs.runScheduled(on(13, 10))
  await storeSchedule(server.pool, daily(12))
  await jobs.runScheduled(on(13, 11))
  assert.deepEqual(await kinds(dir), ["scheduled"])

  await jobs.runScheduled(on(13, 12))
  assert.deepEqual(await kinds(dir), ["scheduled", "scheduled"])
})

test("a day gets one daily backup, also when the server starts again that day", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)

  await new BackupJobs(server.pool, dir).runScheduled()
  const made = new Date((await listBackups(dir))[0].createdAt)
  const jobs = new BackupJobs(server.pool, dir)
  await jobs.runScheduled(made)
  assert.deepEqual(await kinds(dir), ["scheduled"])

  await jobs.runScheduled(new Date(made.getFullYear(), made.getMonth(), made.getDate() + 1, 3, 30))
  assert.deepEqual(await kinds(dir), ["scheduled", "scheduled"])
})

test("a weekly schedule makes one backup a week, and a daily one made since counts for the week", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  const jobs = new BackupJobs(server.pool, dir)

  await jobs.runScheduled(on(14, 10))
  await storeSchedule(server.pool, weekly(1, 3))
  for (let day = 15; day <= 20; day++) await jobs.runScheduled(on(day, 10))
  assert.deepEqual(await kinds(dir), ["scheduled"])

  await jobs.runScheduled(on(21, 3))
  assert.deepEqual(await kinds(dir), ["scheduled", "scheduled"])
})

test("with the schedule off no backup is made and an old failure no longer shows", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  const jobs = new BackupJobs(server.pool, dir)
  jobs.lastFailure = { at: on(12, 3).toISOString(), message: "Can't write to /backups" }

  await storeSchedule(server.pool, { ...daily(3), every: "off" })
  await jobs.runScheduled(on(13, 10))

  assert.deepEqual(await readdir(dir), [])
  assert.equal(jobs.lastFailure, undefined)
})

test("only as many scheduled backups as the schedule keeps stay, while those made by hand or before a restore stay too", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  await writeBackup(server.pool, dir, "by-hand")
  await writeBackup(server.pool, dir, "before-restore")
  await storeSchedule(server.pool, daily(3, 3))
  const jobs = new BackupJobs(server.pool, dir)

  for (let day = 14; day <= 18; day++) await jobs.runScheduled(on(day, 10))

  const files = await listBackups(dir)
  assert.equal(files.filter(isScheduled).length, 3)
  assert.deepEqual(files.slice(-2).map(kindOf), ["before-restore", "by-hand"])
})

test("no scheduled backup starts while a restore holds the tables, and the day's comes once it ends", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  const jobs = new BackupJobs(server.pool, dir)

  jobs.restore = { name: "a.backup", fromSetup: false, state: "running" }
  await jobs.runScheduled(on(13, 10))
  assert.deepEqual(await readdir(dir), [])

  jobs.restore = undefined
  await jobs.runScheduled(on(13, 10, 1))
  assert.deepEqual(await kinds(dir), ["scheduled"])
})

test("a server without a setup has no scheduled backup and no failure to show", async (t) => {
  const db = await createDatabase()
  t.after(db.drop)
  await migrate(db.pool)
  const dir = await backupDir(t)
  const jobs = new BackupJobs(db.pool, dir)

  await jobs.runScheduled()

  assert.deepEqual(await readdir(dir), [])
  assert.equal(jobs.lastFailure, undefined)
})

test("a failed scheduled backup says why, tries again an hour later, so a weekly one doesn't wait a week, and clears once one works", async (t) => {
  const server = await start(t)
  await storeSchedule(server.pool, weekly(0, 3))
  const dir = join(await backupDir(t), "backups")
  const jobs = new BackupJobs(server.pool, dir)

  await assert.rejects(jobs.runScheduled(on(13, 10)), /Can't write to .+backups\. Mount a folder there/)
  await mkdir(dir)
  await jobs.runScheduled(on(13, 10, 59))
  assert.match(jobs.lastFailure!.message, /Can't write to/)
  assert.deepEqual(await readdir(dir), [])

  await jobs.runScheduled(on(13, 11))
  assert.equal(jobs.lastFailure, undefined)
  assert.deepEqual(await kinds(dir), ["scheduled"])
})

test("two runs at once make one backup, also when the second already asks for the next one", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  const jobs = new BackupJobs(server.pool, dir)

  await Promise.all([jobs.runScheduled(on(13, 10)), jobs.runScheduled(on(14, 10))])

  assert.deepEqual(await kinds(dir), ["scheduled"])
})

/** A layout this version doesn't know, as a later version leaves its files behind when the server goes back. */
const later = { server: "0.2.0", migrations: migrations.length + 1, schema: "later steps" }

test("a scheduled backup that a later version made before going back doesn't stand in for this version's", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  await headerOnly(dir, "later.backup", { ...later, createdAt: on(13, 9).toISOString() })

  await new BackupJobs(server.pool, dir).runScheduled(on(13, 10))

  assert.equal((await listBackups(dir)).filter((file) => isScheduled(file) && !("restoreWith" in file)).length, 1)
})

test("a scheduled backup of the version before an update stands in, since this version restores it", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  const steps = migrations.length - 1
  await headerOnly(dir, "older.backup", {
    migrations: steps,
    schema: schemaHash(steps),
    createdAt: on(13, 9).toISOString()
  })

  await new BackupJobs(server.pool, dir).runScheduled(on(13, 10))

  assert.deepEqual(await kinds(dir), ["scheduled"])
})

test("a scheduled backup dated ahead by a wrong clock doesn't hold off the next ones", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  await headerOnly(dir, "ahead.backup", { createdAt: new Date(2030, 0, 1).toISOString() })

  await new BackupJobs(server.pool, dir).runScheduled(on(13, 10))

  assert.deepEqual(await kinds(dir), ["scheduled", "scheduled"])
})

test("a kind a later version made lists as it is and stays restorable, so a rollback can read its files", async (t) => {
  const dir = await backupDir(t)
  await headerOnly(dir, "later.backup", { kind: "after-move", createdAt: on(13, 3).toISOString() })

  const [file] = await listBackups(dir)

  assert.equal("kind" in file && file.kind, "after-move")
  assert.ok(!("restoreWith" in file))
})

test("the list shows every backup newest first, why the server can't read one, and leaves out one that went", async (t) => {
  const server = await start(t)
  const dir = await backupDir(t)
  const older = await writeBackup(server.pool, dir, "by-hand")
  const newer = await writeBackup(server.pool, dir, "scheduled")
  await writeFile(join(dir, "notes.backup"), gzipSync('{"colota":"export"}\n'))
  // One line that never ends, which the server must not read into memory whole.
  await writeFile(join(dir, "endless.backup"), gzipSync(Buffer.alloc(65 * 1024 * 1024, "a")))
  await writeFile(join(dir, "copied.backup"), "", { mode: 0o200 })
  await writeFile(join(dir, "colota-2026-12-13-030000-000.backup.partial"), "")
  // Deleted between reading the folder and reading the file, as the turnover of scheduled backups can.
  await symlink(join(dir, "gone"), join(dir, "deleted.backup"))

  const files = await listBackups(dir)
  const byName = new Map(files.map((file) => [file.name, kindOf(file)]))

  assert.equal(files.length, 5)
  assert.deepEqual(
    files.filter((file) => "kind" in file).map(({ name }) => join(dir, name)),
    [newer, older]
  )
  assert.equal(byName.get("notes.backup"), "This file is not a Colota Server backup")
  assert.equal(byName.get("endless.backup"), "The backup is cut off or damaged")
  assert.match(byName.get("copied.backup")!, /It has to belong to user 65532/)
  assert.equal(byName.get(newer.split("/").pop()!), "scheduled")
  assert.ok(files.every((file) => !("restoreWith" in file)))
})

test("long lines one after the other all read, since the limit is for one line and not for the file", async (t) => {
  const dir = await backupDir(t)
  const line = "a".repeat(33 * 1024 * 1024)
  await writeFile(join(dir, "long.backup"), gzipSync(`${line}\n${line}\n`))

  const lengths: number[] = []
  for await (const read of gzipLines(join(dir, "long.backup"))) lengths.push(read.length)

  assert.deepEqual(lengths, [line.length, line.length])
})

test("a header whose step count isn't a whole number from 1 on is no backup, so no restore takes it as one", async (t) => {
  const dir = await backupDir(t)
  for (const [name, migrations] of [
    ["text", "2"],
    ["zero", 0],
    ["half", 1.5]
  ] as const) {
    await headerOnly(dir, `${name}.backup`, { migrations, createdAt: on(13, 3).toISOString() })
  }

  const files = await listBackups(dir)

  assert.deepEqual(new Set(files.map(kindOf)), new Set(["This file is not a Colota Server backup"]))
})

test("a backup of a layout this version doesn't know names the version that restores it instead of failing after the password", async (t) => {
  const dir = await backupDir(t)
  await headerOnly(dir, "later.backup", { ...later, createdAt: on(13, 3).toISOString() })

  const [file] = await listBackups(dir)

  assert.ok("kind" in file)
  assert.equal(file.restoreWith, "0.2.0")
})
