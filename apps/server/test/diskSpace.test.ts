import assert from "node:assert/strict"
import { test } from "node:test"
import { diskSpaceOf, diskSpaceReader, disksReader } from "../src/history/diskSpace.ts"

test("blocks only root may fill don't count as room, so the disk reads full when the server can't write any more", () => {
  const disk = { frsize: 4096, blocks: 100, bfree: 5 }

  assert.deepEqual(diskSpaceOf({ ...disk, bavail: 0 }), { used: 95 * 4096, total: 95 * 4096 })
  assert.deepEqual(diskSpaceOf({ ...disk, bfree: 45, bavail: 40 }), { used: 55 * 4096, total: 95 * 4096 })
})

test("a backup folder that never answers holds up neither the page nor more than one thread", async () => {
  let reads = 0
  const read = diskSpaceReader("/backups", () => {
    reads++
    return new Promise(() => {})
  })

  assert.deepEqual(await Promise.all([read(), read()]), [null, null])
  assert.equal(await read(), null)
  assert.equal(reads, 1)
})

test("each visit reads the disk again, so the page shows a disk that filled up meanwhile", async () => {
  let bfree = 90
  const read = diskSpaceReader("/backups", async () => {
    bfree -= 10
    return { type: 0, bsize: 1, frsize: 1, blocks: 100, bfree, bavail: bfree, files: 0, ffree: 0 }
  })

  assert.deepEqual(await read(), { used: 20, total: 100 })
  assert.deepEqual(await read(), { used: 30, total: 100 })
})

/** A reader whose server disk and backup disk have 1000 bytes and these many free. */
const disksWith = (serverFree: number, backupsFree: number, backupsTotal = 1000) =>
  disksReader("/backups", async (folder) => {
    const [blocks, bfree] = folder === "/" ? [1000, serverFree] : [backupsTotal, backupsFree]
    return { type: 0, bsize: 1, frsize: 1, blocks, bfree, bavail: bfree, files: 0, ffree: 0 }
  })

test("backups on the server's disk show it once, even when a write lands between the two reads", async () => {
  assert.deepEqual(await disksWith(400, 395)(), { server: { used: 600, total: 1000 }, backups: null })
})

test("backups on another disk show both, also when it is the same model", async () => {
  assert.deepEqual((await disksWith(400, 900)()).backups, { used: 100, total: 1000 })
  assert.deepEqual((await disksWith(400, 400, 2000)()).backups, { used: 1600, total: 2000 })
})

test("an offline backup folder still shows the server's disk", async () => {
  const stats = { type: 0, bsize: 1, frsize: 1, blocks: 10, bfree: 4, bavail: 4, files: 0, ffree: 0 }
  const read = disksReader("/backups", (folder) => (folder === "/" ? Promise.resolve(stats) : new Promise(() => {})))

  assert.deepEqual(await read(), { server: { used: 6, total: 10 }, backups: null })
})
