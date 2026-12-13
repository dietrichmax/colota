import assert from "node:assert/strict"
import { test } from "node:test"
import type { Backups } from "../web/src/api.ts"
import {
  fileWhenText,
  kindText,
  restoredText,
  restoreText,
  scheduleText,
  spanText,
  whenText
} from "../web/src/components/features/backups/backupText.ts"
import { dayOf } from "../web/src/utils/dates.ts"

const backups = { every: "day", weekday: 0, hour: 3, timeZone: "Europe/Berlin", kept: 14, dir: "/backups" } as Backups

test("the schedule names the server's time zone, since 03:00 there may be another hour in the browser", () => {
  assert.equal(scheduleText(backups), "Every day at 03:00 Europe/Berlin · last 14 kept (2 weeks) · in /backups")
  assert.equal(
    scheduleText({ ...backups, every: "week", weekday: 0, kept: 8 }),
    "Every Sunday at 03:00 Europe/Berlin · last 8 kept (about 2 months) · in /backups"
  )
  assert.equal(scheduleText({ ...backups, every: "off" }), "Scheduled backups are off · in /backups")
})

test("the schedule leaves out a span that only repeats the count, as 7 daily backups reaching back 7 days", () => {
  assert.equal(scheduleText({ ...backups, kept: 7 }), "Every day at 03:00 Europe/Berlin · last 7 kept · in /backups")
  assert.equal(
    scheduleText({ ...backups, every: "week", weekday: 1, kept: 3 }),
    "Every Monday at 03:00 Europe/Berlin · last 3 kept · in /backups"
  )
})

test("the number kept says how far back it reaches, since 14 weekly backups reach seven times as far as 14 daily ones", () => {
  assert.equal(spanText({ every: "day", kept: 1 }), "1 day")
  assert.equal(spanText({ every: "day", kept: 7 }), "7 days")
  assert.equal(spanText({ every: "day", kept: 21 }), "3 weeks")
  assert.equal(spanText({ every: "day", kept: 30 }), "about 1 month")
  assert.equal(spanText({ every: "week", kept: 14 }), "about 3 months")
  assert.equal(spanText({ every: "week", kept: 52 }), "about 1 year")
  assert.equal(spanText({ every: "day", kept: 365 }), "about 1 year")
  assert.equal(spanText({ every: "week", kept: 104 }), "about 2 years")
  assert.equal(spanText({ every: "week", kept: 365 }), "about 7 years")
})

test("a backup shows its kind, one a later version made as it is, or why the server can't read it in its place", () => {
  const file = { name: "a.backup", bytes: 1, createdAt: "2026-12-13T02:00:00.000Z" }
  assert.equal(kindText({ ...file, kind: "before-restore" }), "before a restore")
  assert.equal(kindText({ ...file, kind: "before-update", updateTo: "0.2.0" }), "before the update to 0.2.0")
  assert.equal(kindText({ ...file, kind: "after-move" }), "after-move")
  assert.equal(kindText({ ...file, problem: "Can't read it" }), "Can't read it")
})

test("a backup says Today, Yesterday or its date before the time, by the browser's dates", () => {
  const now = new Date(2026, 11, 13, 0, 30).getTime()
  const time = (at: Date) => at.toLocaleTimeString(undefined, { timeStyle: "short" })
  const today = new Date(2026, 11, 13, 0, 5)
  const yesterday = new Date(2026, 11, 12, 23, 55)
  const before = new Date(2026, 11, 11, 3)

  assert.equal(fileWhenText(today.toISOString(), now), `Today ${time(today)}`)
  assert.equal(fileWhenText(yesterday.toISOString(), now), `Yesterday ${time(yesterday)}`)
  assert.equal(fileWhenText(before.toISOString(), now), `${dayOf(before.toISOString())} ${time(before)}`)
})

test("a restore says while it runs that requests wait, and afterwards where the state before it went", () => {
  const started = { name: "a.backup", startedAt: "2026-12-13T10:00:00.000Z" }
  assert.match(restoreText({ ...started, state: "running" }), /^Restoring a\.backup\. Requests to the server wait/)
  const createdAt = "2026-12-12T02:00:00.000Z"
  assert.equal(
    restoreText({ ...started, state: "done", server: "0.1.0", createdAt, saved: "b.backup" }),
    `Restored the backup Colota Server 0.1.0 made on ${whenText(createdAt)}. The state before it is saved as b.backup.`
  )
  assert.equal(
    restoreText({ ...started, state: "failed", message: "The backup is cut off or damaged" }),
    "Restoring a.backup didn't work, so nothing changed: The backup is cut off or damaged"
  )
})

test("after a restore from the setup, the page names the backup's date when it knows it and says whose account signs in", () => {
  const createdAt = "2026-12-12T02:00:00.000Z"
  assert.equal(
    restoredText(createdAt),
    `This server now holds the backup from ${whenText(createdAt)}. Sign in with your account from the old server.`
  )
  // A page reloaded during the restore never saw which backup it was.
  assert.equal(restoredText(), "This server now holds the backup. Sign in with your account from the old server.")
})
