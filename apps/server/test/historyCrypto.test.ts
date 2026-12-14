import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { deflateRawSync } from "node:zlib"
import { type Bytes, frame, fromBase64, text, unframe } from "../web/src/history/bytes.ts"
import { openSealedKey, sealKey } from "../web/src/history/keptKey.ts"
import { blockKeyOf, openSeed, wrapSeed } from "../web/src/history/keys.ts"
import { pointsOf } from "../web/src/history/day.ts"
import { decodePoints, localDate, openBlock, type Point } from "../web/src/history/points.ts"

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8"))
const account = fromBase64(fixture.account)
const keyCheck = fromBase64(fixture.seed.keyCheck)
const DAY = fixture.day
const dateOf = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10)
const seed = () => fromBase64(fixture.seed.seed)
const openWrapped = (unlockKey: string, forAccount = account, check = keyCheck) =>
  openSeed(fromBase64(unlockKey), fromBase64(fixture.password.wrappedKey), "colota/wrapped-key/v2", forAccount, check)

test("the browser opens the seed with the password and reads the blocks of fixtures/server with it", async () => {
  const opened = (await openWrapped(fixture.password.unlockKey))!
  assert.deepEqual(opened, seed())
  const blockKey = await blockKeyOf(opened)

  for (const block of fixture.blocks) {
    const points = await openBlock(blockKey, fromBase64(block.bytes))
    // A summary's path is in centimetres, and the first point's step is the reader's to measure.
    const columns = block.points.map(({ path, ...point }: { path?: number }, i: number) => ({
      ...point,
      ...(path !== undefined && i > 0 && { path: path / 100 })
    }))
    assert.deepEqual(
      points.map(({ at, zoneName, noteText, edit, ...columns }) => columns),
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
    // An edit names the point before its boundary by its time.
    assert.deepEqual(
      points.map((point) => point.edit),
      block.points.map((point: { time: number }, i: number) => {
        const edit = block.edits.find((edit: { index: number }) => edit.index === i)
        return edit && { before: block.header.day * 86_400 + point.time - edit.gap, action: edit.action }
      })
    )
  }
})

test("the browser wraps the seed byte for byte as fixtures/server, so a phone and every browser open it", async () => {
  const wrapped = fromBase64(fixture.password.wrappedKey)

  const made = await wrapSeed(fromBase64(fixture.password.unlockKey), seed(), account, wrapped.slice(0, 12))

  assert.deepEqual(made, wrapped)
})

test("a wrong password, a wrapped seed of another account or a seed that isn't the account's opens nothing", async () => {
  assert.equal(await openWrapped(fixture.password.loginKey), null)
  assert.equal(await openWrapped(fixture.password.unlockKey, new Uint8Array(16)), null)
  // After a reset with new recovery words, the old wrapped seed must not open the new account's history.
  assert.equal(await openWrapped(fixture.password.unlockKey, account, new Uint8Array(32)), null)
})

test("a day shows every point it can open and counts the blocks it can't, so missing points don't look like an empty day", async () => {
  const junk = fromBase64(fixture.blocks[0].bytes)
  // The last byte of the AES-GCM tag.
  junk[junk.length - 1] ^= 1
  const blocks = [
    ...fixture.blocks.map((block: { bytes: string }) => block.bytes),
    Buffer.from(junk).toString("base64")
  ]
  const read = async (from: number, to: number) => {
    assert.deepEqual([from, to], [DAY - 1, DAY + 1])
    return [{ day: DAY, inventory: blocks.map((block: string) => ({ block })) }]
  }
  const blockKey = await blockKeyOf(seed())
  const opened = await Promise.all(
    fixture.blocks.map((block: { bytes: string }) => openBlock(blockKey, fromBase64(block.bytes)))
  )
  const expected = opened
    .flat()
    .filter((point: Point) => localDate(point) === "2026-11-30")
    .map((point: Point) => point.at)
    .sort((a: number, b: number) => a - b)

  const day = await pointsOf(seed(), { from: "2026-11-30", to: "2026-11-30" }, read)

  assert.ok(expected.length > 0)
  assert.deepEqual(
    day.points.map((point) => point.at),
    expected
  )
  assert.equal(day.unreadable, 1)
})

test("a range reads from the UTC day before its first date to the one after its last and keeps only its own dates", async () => {
  const blocks = fixture.blocks.map((block: { bytes: string }) => ({ block: block.bytes }))
  const asked: number[][] = []
  // Answers with the fixture's day whatever is asked, so only the date filter decides what comes back.
  const read = async (from: number, to: number) => {
    asked.push([from, to])
    return [{ day: DAY, inventory: blocks }]
  }
  const blockKey = await blockKeyOf(seed())
  const opened = await Promise.all(
    fixture.blocks.map((block: { bytes: string }) => openBlock(blockKey, fromBase64(block.bytes)))
  )
  const all = opened.flat()

  const around = await pointsOf(seed(), { from: dateOf(DAY - 1), to: dateOf(DAY + 1) }, read)
  const later = await pointsOf(seed(), { from: dateOf(DAY + 2), to: dateOf(DAY + 5) }, read)

  assert.deepEqual(asked, [
    [DAY - 2, DAY + 2],
    [DAY + 1, DAY + 6]
  ])
  assert.ok(all.length > 0)
  assert.equal(around.points.length, all.length)
  assert.deepEqual(later.points, [])
})

test("a range left before its blocks are opened stops there instead of opening them for nothing", async () => {
  const left = new AbortController()
  const read = async () => {
    left.abort()
    return [
      {
        day: DAY,
        // Touched only by a pointsOf that went on to open the blocks.
        get inventory(): { block?: string }[] {
          throw new Error("opened")
        }
      }
    ]
  }

  await assert.rejects(pointsOf(seed(), { from: dateOf(DAY), to: dateOf(DAY) }, read, left.signal), {
    name: "AbortError"
  })
})

test("a block of another account doesn't open, and the header can't be changed without the block failing", async () => {
  const block = fromBase64(fixture.blocks[0].bytes)
  await assert.rejects(openBlock(await blockKeyOf(new Uint8Array(32)), block))

  // The server reads the header; moving a block to another day must not move its points there.
  const [header, iv, sealed] = unframe(block)
  const movedHeader = new TextDecoder().decode(header).replace(`"day":${DAY}`, `"day":${DAY - 1}`)
  assert.notEqual(movedHeader, new TextDecoder().decode(header))
  await assert.rejects(openBlock(await blockKeyOf(seed()), frame([text.encode(movedHeader), iv, sealed])))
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

test("a number at the 32-bit edge reads as the app reads it and one past it stops the decoder", () => {
  // One point in zone "A" whose latitude takes five bytes, then its trip edit list.
  const onePoint = (fifthByte: number, ...edits: number[]) =>
    Uint8Array.from([1, 1, 1, 0x41, 0, 0, 0xff, 0xff, 0xff, 0xff, fifthByte, ...Array(10).fill(0), ...edits])
  assert.equal(decodePoints(onePoint(0x0f)).points[0].lat, -(2 ** 31))
  const maxGap = onePoint(0x0f, 1, 0, 0xff, 0xff, 0xff, 0xff, 0x07, 1)
  assert.deepEqual(decodePoints(maxGap).edits, [{ index: 0, gap: 2 ** 31 - 1, action: 1 }])
  for (const broken of [onePoint(0x10), onePoint(0x0f, 1, 0, 0x80, 0x80, 0x80, 0x80, 0x08, 1)]) {
    assert.throws(() => decodePoints(broken))
  }
})

test("a point outside its day, an index past its list or broken text stops the decoder, as the app refuses it", () => {
  const zoneA = [1, 1, 1, 0x41, 0]
  const broken = [
    [...zoneA, 1, ...Array(11).fill(0)],
    [...zoneA, ...Array(9).fill(0), 2, 0, 0],
    [...zoneA, ...Array(10).fill(0), 2, 0],
    [0, 0, 2, 0],
    [1, 1, 1, 0xc3, 0, ...Array(12).fill(0)]
  ]
  for (const bytes of broken) assert.throws(() => decodePoints(Uint8Array.from(bytes)))
  const byteOrderMark = Uint8Array.from([1, 1, 4, 0xef, 0xbb, 0xbf, 0x41, 0, ...Array(12).fill(0)])
  assert.deepEqual(decodePoints(byteOrderMark).zones, ["\ufeffA"])
})

test("a point belongs to the local date in its own zone, so a late evening in Berlin is not the next UTC day", () => {
  const point = (at: number, zoneName: string) => ({ at, zoneName }) as Point
  // 2026-06-30 23:30 UTC is already July 1st in Berlin, and still June 30th in New York.
  const at = Date.UTC(2026, 5, 30, 23, 30) / 1000

  assert.equal(localDate(point(at, "Europe/Berlin")), "2026-07-01")
  assert.equal(localDate(point(at, "America/New_York")), "2026-06-30")
})

test("a kept seed is 60 bytes, as the server takes it, and only this browser's key opens it", async () => {
  const opened = seed()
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

/** Encoded points as a block of `kind` sealed under a block key, and the key that opens it. */
async function sealedBlock(encoded: Uint8Array, kind: string, key?: CryptoKey): Promise<[Bytes, CryptoKey]> {
  const compressed = deflateRawSync(encoded)
  const plaintext = new Uint8Array(128)
  new DataView(plaintext.buffer).setUint32(0, compressed.length)
  plaintext.set(compressed, 4)
  key ??= await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])
  const header = text.encode(JSON.stringify({ day: DAY, kind }))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const additionalData = frame([text.encode("colota/block/v2"), header])
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, key, plaintext)
  return [frame([header, iv, new Uint8Array(sealed)]), key]
}

const COLUMNS = [[60, 120, 600], [1, 2, 3], [4, 5, 6], ...Array.from({ length: 9 }, () => [0, 0, 0])]

test("a summary block's points say how many points each stands for and the path to it, the first one's left out", async () => {
  const encoded = encodePoints([...COLUMNS, [1, 5, 2], [0, 31_250, 120_005]])
  const [summary, key] = await sealedBlock(encoded, "summary")

  const points = await openBlock(key, summary)
  assert.deepEqual(
    points.map((point) => [point.at - DAY * 86_400, point.count, point.path]),
    [
      [60, 1, undefined],
      [120, 5, 312.5],
      [600, 2, 1200.05]
    ]
  )
  // Read as a day block, the summary's extra columns don't make trip edits.
  await assert.rejects(openBlock(key, (await sealedBlock(encoded, "day", key))[0]))
})

test("a block's trip edits land on the point after their boundary, with the time of the point before it", async () => {
  // The first point's edit reaches into the day before; the second skips one point and merges over 480 s.
  const edits = [
    [0, 90, 1],
    [2, 480, 0]
  ]
  const [block, key] = await sealedBlock(encodePoints(COLUMNS, edits), "day")

  const points = await openBlock(key, block)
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
