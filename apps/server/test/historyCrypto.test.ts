import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { deflateRawSync } from "node:zlib"
import { type Bytes, frame, fromBase64 } from "../web/src/history/bytes.ts"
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
    // A summary's path is in centimetres, and the first point's step is the reader's to measure.
    const columns = block.points.map(({ path, ...point }: { path?: number }, i: number) => ({
      ...point,
      ...(path !== undefined && i > 0 && { path: path / 100 })
    }))
    assert.deepEqual(
      points.map(({ at, zoneName, noteText, ...columns }) => columns),
      columns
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
  assert.deepEqual(decodePoints(new Uint8Array([0, 0, 0])), { zones: [], notes: [], points: [], edits: [] })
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

/** Points as FORMATS.md encodes them, each column as zigzag differences, zones UTC, then the trip edits if any. */
function encodePoints(columns: number[][], edits?: number[][]): Uint8Array {
  const bytes: number[] = []
  const varint = (value: number) => {
    for (; value >= 128; value = Math.floor(value / 128)) bytes.push((value % 128) + 128)
    bytes.push(value)
  }
  varint(columns[0].length)
  varint(1)
  varint(3)
  bytes.push(...new TextEncoder().encode("UTC"))
  varint(0)
  for (const column of columns) {
    let previous = 0
    for (const value of column) {
      const step = value - previous
      varint(step < 0 ? -step * 2 - 1 : step * 2)
      previous = value
    }
  }
  if (edits) {
    varint(edits.length)
    for (const edit of edits) edit.forEach(varint)
  }
  return Uint8Array.from(bytes)
}

/** Encoded points as a block of `kind` sealed under the day key `id`, and the keys that open it. */
async function sealedBlock(encoded: Uint8Array, kind: string, keys?: DayKeys): Promise<[Bytes, DayKeys]> {
  const compressed = deflateRawSync(encoded)
  const plaintext = new Uint8Array(128)
  new DataView(plaintext.buffer).setUint32(0, compressed.length)
  plaintext.set(compressed, 4)
  keys ??= new Map([
    ["id", await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])]
  ])
  const header = new TextEncoder().encode(JSON.stringify({ day: DAY, key: "id", kind }))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: header },
    keys.get("id")!,
    plaintext
  )
  return [frame([frame([header, iv, new Uint8Array(sealed)]), new Uint8Array(64)]), keys]
}

const COLUMNS = [[60, 120, 600], [1, 2, 3], [4, 5, 6], ...Array.from({ length: 9 }, () => [0, 0, 0])]

test("a summary block's points say how many points each stands for and the path to it, the first one's left out", async () => {
  const encoded = encodePoints([...COLUMNS, [1, 5, 2], [0, 31_250, 120_005]])
  const [summary, keys] = await sealedBlock(encoded, "summary")

  const points = (await openBlock(keys, summary))!
  assert.deepEqual(
    points.map((point) => [point.at - DAY * 86_400, point.count, point.path]),
    [
      [60, 1, undefined],
      [120, 5, 312.5],
      [600, 2, 1200.05]
    ]
  )
  // Read as a day block, the summary's extra columns don't make trip edits.
  await assert.rejects(openBlock(keys, (await sealedBlock(encoded, "day", keys))[0]))
})

test("a block's trip edits land on the point after their boundary, with the time of the point before it", async () => {
  // The first point's edit reaches into the day before; the second skips one point and merges over 480 s.
  const edits = [
    [0, 90, 1],
    [2, 480, 0]
  ]
  const [block, keys] = await sealedBlock(encodePoints(COLUMNS, edits), "day")

  const points = (await openBlock(keys, block))!
  const start = DAY * 86_400
  assert.deepEqual(
    points.map((point) => point.edit),
    [{ before: start - 30, action: 1 }, undefined, { before: start + 120, action: 0 }]
  )
})

test("a trip edit that names no point of the block, a zero gap or an unknown action stops the decoder", () => {
  const columns = [[60, 120], [1, 2], [4, 5], ...Array.from({ length: 9 }, () => [0, 0])]
  const broken = [
    [[2, 60, 1]],
    [
      [1, 60, 1],
      [0, 60, 1]
    ],
    [[1, 0, 1]],
    [[1, 60, 2]]
  ]
  for (const edits of broken) assert.throws(() => decodePoints(encodePoints(columns, edits)), /names no boundary/)
  const tooMany = [...encodePoints(columns), 40, 1, 60]
  assert.throws(() => decodePoints(Uint8Array.from(tooMany)), /end too early/)
  assert.deepEqual(decodePoints(encodePoints(columns, [])).edits, [])
})
