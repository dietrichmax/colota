import assert from "node:assert/strict"
import { test } from "node:test"
import { diskNote } from "../web/src/utils/diskSpace.ts"

const roomy = { used: 89, total: 100 }
const nearlyFull = { used: 90, total: 100 }

test("each nearly full disk says what stops, so a red bar never stands without a reason", () => {
  assert.match(diskNote(nearlyFull, roomy), /phones can't upload/)
  assert.doesNotMatch(diskNote(nearlyFull, roomy), /backups fail/)
  assert.match(diskNote(roomy, nearlyFull), /backups fail/)
  assert.doesNotMatch(diskNote(roomy, nearlyFull), /phones/)
  assert.match(diskNote(nearlyFull, nearlyFull), /phones can't upload.*backups fail/)
})

test("a backup folder that can't be read says nothing about backups, whatever the server disk holds", () => {
  assert.doesNotMatch(diskNote(nearlyFull, null), /backups/)
})

test("with room on both disks the note warns of nothing", () => {
  assert.doesNotMatch(diskNote(roomy, roomy), /fail|can't/)
})
