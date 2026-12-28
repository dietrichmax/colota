import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import type { StoredDay } from "../web/src/api/history.ts"
import { fromBase64, toBase64 } from "../web/src/history/bytes.ts"
import { blockKeyOf } from "../web/src/history/keys.ts"
import type { Trashed } from "../web/src/history/trash.ts"
import { lastPointOf } from "../web/src/history/lastPoint.ts"
import { encodePoints, pack, sealBlock } from "../web/src/history/seal.ts"
import type { ImportPoint } from "../web/src/import/dawarich.ts"
import { dayColumns } from "../web/src/import/days.ts"

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8"))
const seed = fromBase64(fixture.seed.seed)
const DAY = 20_430
const start = DAY * 86_400
const PHONE = "cGhvbmUtcGhvbmUtcGhvbg=="
const IMPORT = "aW1wb3J0LWltcG9ydC1pbQ=="

const point = (at: number, battery: number): ImportPoint => ({
  at,
  lat: 48.1,
  lon: 11.5,
  accuracy: null,
  altitude: null,
  bearing: null,
  battery,
  batteryStatus: 2
})

async function block(device: string, points: ImportPoint[]) {
  const plaintext = await pack(encodePoints(dayColumns({ day: DAY, points }, "Europe/Berlin")))
  const header = { account: "", device, series: "", day: DAY, first: 1, last: points.length, kind: "day" as const }
  const sealed = await sealBlock(await blockKeyOf(seed), { ...header, replaces: [], sealed: start }, plaintext)
  return { device, block: toBase64(sealed) }
}

test("the phone's newest point is its own, though an import holds a later one", async () => {
  const days: StoredDay[] = [
    {
      day: DAY,
      inventory: [
        await block(PHONE, [point(start + 60, 80), point(start + 120, 72)]),
        await block(IMPORT, [point(start + 600, 15)])
      ]
    }
  ]

  const { point: last } = await lastPointOf(seed, PHONE, days, [])

  assert.equal(last?.at, start + 120)
  assert.equal(last?.battery, 72)
})

test("days without a block of the phone have no last point, rather than another writer's", async () => {
  const days: StoredDay[] = [{ day: DAY, inventory: [await block(IMPORT, [point(start + 600, 15)])] }]

  assert.deepEqual(await lastPointOf(seed, PHONE, days, []), { point: null, unreadable: 0 })
})

test("a block of the phone that won't open is counted, since the newest point may be in it", async () => {
  const broken = await block(PHONE, [point(start + 900, 50)])
  const days: StoredDay[] = [
    {
      day: DAY,
      inventory: [
        await block(PHONE, [point(start + 60, 80)]),
        { ...broken, block: broken.block.slice(0, -8) + "AAAAAAA=" }
      ]
    }
  ]

  const { point: last, unreadable } = await lastPointOf(seed, PHONE, days, [])

  assert.equal(last?.at, start + 60)
  assert.equal(unreadable, 1)
})

test("a point in the trash is no last point, while one recorded after trashing is", async () => {
  const days: StoredDay[] = [
    { day: DAY, inventory: [await block(PHONE, [point(start + 60, 80), point(start + 120, 72)])] }
  ]
  const trashedAt = (at: number): Trashed[] => [
    {
      content: { kind: "days", from: "2000-01-01", to: "2099-12-31", points: 1 },
      trashedAt: new Date(at * 1000).toISOString()
    }
  ]

  assert.equal((await lastPointOf(seed, PHONE, days, trashedAt(start + 90))).point?.at, start + 120)
  assert.equal((await lastPointOf(seed, PHONE, days, trashedAt(start + 200))).point, null)
})
