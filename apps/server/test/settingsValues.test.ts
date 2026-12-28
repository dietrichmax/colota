import assert from "node:assert/strict"
import { test } from "node:test"
import type { BackupFile, Backups } from "../web/src/api/backups.ts"
import type { Device, LiveLinkRow } from "../web/src/api/devices.ts"
import type { Storage } from "../web/src/api/history.ts"
import type { MapSource } from "../web/src/api/map.ts"
import type { Me } from "../web/src/api/request.ts"
import { settingsValues } from "../web/src/components/features/settings/settingsValues.ts"

const me = { email: "anna@example.com", version: "0.1.0" } as Me
const phone = (name: string) => ({ name }) as Device
const NOW = new Date(2026, 11, 27, 12).getTime()

test("the menu shows no value for a part that isn't there yet, so nothing reads as empty that isn't", () => {
  assert.deepEqual(
    Object.entries(settingsValues(me, {}, NOW)).filter(([, value]) => value !== undefined),
    [
      ["account", "anna@example.com"],
      ["updates", "0.1.0"]
    ]
  )
})

test("one phone goes by its name and several by their number, and an empty part says so", () => {
  assert.equal(settingsValues(me, { devices: { data: [phone("Pixel 9")] } }).phones, "Pixel 9")
  assert.equal(settingsValues(me, { devices: { data: [phone("Pixel 9"), phone("Pixel 5")] } }).phones, "2")
  const empty = settingsValues(me, { devices: { data: [] }, links: { data: [] }, trash: { data: [] } })
  assert.deepEqual([empty.phones, empty["live-links"], empty.trash], ["none", "none", "empty"])
  assert.equal(settingsValues(me, { links: { data: [{} as LiveLinkRow] } })["live-links"], "1 active")
})

test("the storage reads as used of the limit", () => {
  const storage = { used: 61 * 1024 * 1024, limit: 2 * 1024 ** 3 } as Storage
  assert.equal(settingsValues(me, { storage: { data: storage } }).storage, "61 MB of 2 GB")
})

test("Map shows the host of the basemap, also the one every server starts with", () => {
  assert.equal(settingsValues(me, { map: { data: { map: null, layers: [] } } }).map, "maps.mxd.codes")
  const own = { map: { style: "https://tiles.example.org/style.json" }, layers: [] } as unknown as MapSource
  assert.equal(settingsValues(me, { map: { data: own } }).map, "tiles.example.org")
})

test("Backups shows the newest one the server can read, since a damaged file is no backup to rely on", () => {
  const at = new Date(2026, 11, 26, 3)
  const damaged = { name: "b", bytes: 1, createdAt: new Date(2026, 11, 27, 3).toISOString(), problem: "Cut off" }
  const good = { name: "a", bytes: 1, createdAt: at.toISOString(), kind: "scheduled" }
  const backups = { files: [damaged, good] as BackupFile[] } as Backups
  const time = at.toLocaleTimeString(undefined, { timeStyle: "short" })
  assert.equal(settingsValues(me, { backups: { data: backups } }, NOW).backups, `yesterday, ${time}`)
})
