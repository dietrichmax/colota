import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { fromBase64 } from "../web/src/history/bytes.ts"
import { openSealedKey, sealKey } from "../web/src/history/keptKey.ts"
import { type DayKeys, openKeyCopy, openWrappedKey } from "../web/src/history/keys.ts"
import { keyCopiesOf, pointsOf } from "../web/src/history/day.ts"
import { decodePoints, localDate, openBlock, type Point } from "../web/src/history/points.ts"

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v1.json", import.meta.url), "utf8"))
const [card] = fixture.cards
const account = fromBase64(card.header.account)
const DAY = fixture.blocks[0].header.day
const dateOf = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10)

const recoveryKey = () =>
  openWrappedKey(
    fromBase64(fixture.password.unlockKey),
    fromBase64(fixture.password.wrappedKey),
    account,
    fromBase64(card.header.recovery)
  )

async function dayKeys(): Promise<DayKeys> {
  const secretKey = (await recoveryKey())!
  const copies = fixture.keyCopies.filter(
    (copy: { header: { reader: string } }) => copy.header.reader === fixture.keys.recovery.reader
  )
  const opened = await Promise.all(
    copies.map((copy: { bytes: string }) => openKeyCopy(secretKey, fromBase64(copy.bytes)))
  )
  return new Map(opened.map(({ id, key }) => [id, key]))
}

test("the browser opens the recovery key with the password and reads the blocks of fixtures/server with it", async () => {
  const keys = await dayKeys()

  assert.deepEqual([...keys.keys()].sort(), fixture.keys.days.map((day: { id: string }) => day.id).sort())
  for (const block of fixture.blocks) {
    const points = (await openBlock(keys, fromBase64(block.bytes)))!
    assert.deepEqual(
      points.map(({ at, zoneName, noteText, ...columns }) => columns),
      block.points
    )
    assert.deepEqual(
      points.map((point) => [point.at, point.zoneName, point.noteText]),
      block.points.map((point: { time: number; zone: number; note: number }) => [
        block.header.day * 86_400 + point.time,
        block.zones[point.zone],
        point.note ? block.notes[point.note - 1] : null
      ])
    )
  }
})

test("a wrong password, a wrapped key of another account or a seed that isn't the card's opens nothing", async () => {
  const wrapped = fromBase64(fixture.password.wrappedKey)
  const recovery = fromBase64(card.header.recovery)

  assert.equal(await openWrappedKey(fromBase64(fixture.password.loginKey), wrapped, account, recovery), null)
  assert.equal(
    await openWrappedKey(fromBase64(fixture.password.unlockKey), wrapped, new Uint8Array(16), recovery),
    null
  )
  const kem = fromBase64(card.header.kem)
  assert.equal(await openWrappedKey(fromBase64(fixture.password.unlockKey), wrapped, account, kem), null)
})

test("a day shows every point it can open and counts the blocks it can't, so missing points don't look like an empty day", async () => {
  const secretKey = (await recoveryKey())!
  const junk = fromBase64(fixture.blocks[0].bytes)
  // The last byte of the AES-GCM tag, right before the 64-byte signature and its length.
  junk[junk.length - 69] ^= 1
  const blocks = [
    ...fixture.blocks.map((block: { bytes: string }) => block.bytes),
    Buffer.from(junk).toString("base64")
  ]
  const keyCopies = fixture.keyCopies.map((copy: { bytes: string }) => copy.bytes)
  const read = async (from: number, to: number) => {
    assert.deepEqual([from, to], [DAY - 1, DAY + 1])
    return [{ day: DAY, inventory: blocks.map((block: string) => ({ block })), keyCopies }]
  }
  const keys = await dayKeys()
  const opened = await Promise.all(
    fixture.blocks.map((block: { bytes: string }) => openBlock(keys, fromBase64(block.bytes)))
  )
  const expected = opened
    .flat()
    .filter((point: Point) => localDate(point) === "2026-11-30")
    .map((point: Point) => point.at)
    .sort((a: number, b: number) => a - b)

  const day = await pointsOf(secretKey, { from: "2026-11-30", to: "2026-11-30" }, read)

  assert.ok(expected.length > 0)
  assert.deepEqual(
    day.points.map((point) => point.at),
    expected
  )
  assert.equal(day.unreadable, 1)
})

test("a range reads from the UTC day before its first date to the one after its last and keeps only its own dates", async () => {
  const secretKey = (await recoveryKey())!
  const blocks = fixture.blocks.map((block: { bytes: string }) => ({ block: block.bytes }))
  const keyCopies = fixture.keyCopies.map((copy: { bytes: string }) => copy.bytes)
  const asked: number[][] = []
  // Answers with the fixture's day whatever is asked, so only the date filter decides what comes back.
  const read = async (from: number, to: number) => {
    asked.push([from, to])
    return [{ day: DAY, inventory: blocks, keyCopies }]
  }
  const keys = await dayKeys()
  const opened = await Promise.all(
    fixture.blocks.map((block: { bytes: string }) => openBlock(keys, fromBase64(block.bytes)))
  )
  const all = opened.flat().filter(Boolean) as Point[]

  const around = await pointsOf(secretKey, { from: dateOf(DAY - 1), to: dateOf(DAY + 1) }, read)
  const later = await pointsOf(secretKey, { from: dateOf(DAY + 2), to: dateOf(DAY + 5) }, read)

  assert.deepEqual(asked, [
    [DAY - 2, DAY + 2],
    [DAY + 1, DAY + 6]
  ])
  assert.ok(all.length > 0)
  assert.equal(around.points.length, all.length)
  assert.deepEqual(later.points, [])
})

test("a range left before its blocks are opened stops there instead of opening them for nothing", async () => {
  const secretKey = (await recoveryKey())!
  const left = new AbortController()
  const read = async () => {
    left.abort()
    return [
      {
        day: DAY,
        inventory: [],
        // Touched only by a pointsOf that went on to open the key copies.
        get keyCopies(): string[] {
          throw new Error("opened")
        }
      }
    ]
  }

  await assert.rejects(pointsOf(secretKey, { from: dateOf(DAY), to: dateOf(DAY) }, read, left.signal), {
    name: "AbortError"
  })
})

test("a month key's copy that several days and pages repeat is opened once, since opening one is the slow part", () => {
  const days = [
    { day: 1, inventory: [], keyCopies: ["month", "other"] },
    { day: 2, inventory: [], keyCopies: ["month"] }
  ]
  assert.deepEqual(keyCopiesOf(days), ["month", "other"])
})

test("a block whose day key the browser doesn't have opens as nothing", async () => {
  assert.equal(await openBlock(new Map(), fromBase64(fixture.blocks[0].bytes)), null)
})

test("broken points stop the decoder instead of hanging or filling the tab's memory", () => {
  const varint = (value: number) => {
    const bytes = []
    for (; value >= 128; value = Math.floor(value / 128)) bytes.push((value % 128) | 128)
    return [...bytes, value]
  }
  const overlong = [1, 0, 0, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01, ...Array(11).fill(0)]
  const hugeCount = [...varint(2 ** 31), 0, 0]
  const hugeName = [1, 1, ...varint(2 ** 30), 65]
  const extra = [0, 0, 0, 9]

  for (const bytes of [overlong, hugeCount, hugeName, extra, [1, 0, 0]]) {
    assert.throws(() => decodePoints(new Uint8Array(bytes)))
  }
  assert.deepEqual(decodePoints(new Uint8Array([0, 0, 0])), { zones: [], notes: [], points: [] })
})

test("a point belongs to the local date in its own zone, so a late evening in Berlin is not the next UTC day", () => {
  const point = (at: number, zoneName: string) => ({ at, zoneName }) as Point
  // 2026-06-30 23:30 UTC is already July 1st in Berlin, and still June 30th in New York.
  const at = Date.UTC(2026, 5, 30, 23, 30) / 1000

  assert.equal(localDate(point(at, "Europe/Berlin")), "2026-07-01")
  assert.equal(localDate(point(at, "America/New_York")), "2026-06-30")
})

test("a kept recovery key is 60 bytes, as the server takes it, and only this browser's key opens it", async () => {
  const opened = (await recoveryKey())!
  const { key, sealed } = await sealKey(opened)
  assert.equal(sealed.length, 60)
  assert.equal(key.extractable, false)
  assert.deepEqual(await openSealedKey(key, sealed), opened)

  const other = await sealKey(opened)
  assert.equal(await openSealedKey(other.key, sealed), null)
  const changed = sealed.slice()
  changed[20] ^= 1
  assert.equal(await openSealedKey(key, changed), null)
})
