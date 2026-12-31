import assert from "node:assert/strict"
import { test } from "node:test"
import { readPhotoData } from "../web/src/photos/photoData.ts"

type Entry = [tag: number, value: string | number[] | Entry[]]

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe1])
const DATE = "2026:12:04 08:52:00"
const TAKEN = Date.UTC(2026, 11, 4, 8, 52) / 1000
const NOTHING = { takenAt: null, offset: null, located: false }

/** An EXIF block with these tags: a text, fractions or an index of its own. The first index is at `first`. */
function exif(entries: Entry[], little = true, first = 8): Buffer {
  const parts: Buffer[] = []
  let end = first
  const u16 = (value: number) => {
    const bytes = Buffer.alloc(2)
    return (little ? bytes.writeUInt16LE(value) : bytes.writeUInt16BE(value), bytes)
  }
  const u32 = (value: number) => {
    const bytes = Buffer.alloc(4)
    return (little ? bytes.writeUInt32LE(value) : bytes.writeUInt32BE(value), bytes)
  }
  function add(bytes: Buffer): number {
    parts.push(bytes)
    end += bytes.length
    return end - bytes.length
  }
  function index(entries: Entry[]): number {
    const own = Buffer.alloc(2 + entries.length * 12 + 4)
    const at = add(own)
    u16(entries.length).copy(own)
    entries.forEach(([tag, value], i) => {
      let [type, count, field] = [4, 1, 0]
      if (typeof value === "string") [type, count, field] = [2, value.length + 1, add(Buffer.from(`${value}\0`))]
      else if (typeof value[0] === "number") {
        const fractions = (value as number[]).flatMap((part) =>
          Number.isNaN(part) ? [u32(0), u32(0)] : [u32(Math.round(part * 100)), u32(100)]
        )
        ;[type, count, field] = [5, value.length, add(Buffer.concat(fractions))]
      } else field = index(value as Entry[])
      Buffer.concat([u16(tag), u16(type), u32(count), u32(field)]).copy(own, 2 + i * 12)
    })
    return at
  }
  index(entries)
  return Buffer.concat([Buffer.from(little ? "II*\0" : "MM\0*"), u32(first), Buffer.alloc(first - 8), ...parts])
}

const camera = (...entries: Entry[]): Entry => [0x8769, entries]
const gps = (latitude: number[], longitude: number[]): Entry => [
  0x8825,
  [
    [2, latitude],
    [4, longitude]
  ]
]
const read = (...parts: (Buffer | string)[]) =>
  readPhotoData(new Blob([Buffer.concat(parts.map((part) => Buffer.from(part as string)))]))

test("date, time offset and location are read in both byte orders", async () => {
  for (const little of [true, false]) {
    const block = exif([camera([0x9003, DATE], [0x9011, "+05:30"]), gps([48, 8, 6.5], [11, 34, 57])], little)
    assert.deepEqual(await read(JPEG, "Exif\0\0", block), { takenAt: TAKEN, offset: 19_800, located: true })
  }
  const west = exif([camera([0x9003, DATE], [0x9011, "-03:30"])])
  assert.equal((await read(JPEG, west))!.offset, -12_600)
})

test("a photo is known by its first bytes, whatever its name says", async () => {
  const block = exif([camera([0x9003, DATE])])
  const box = (brands: string) =>
    Buffer.concat([Buffer.from([0, 0, 0, 8 + brands.length]), Buffer.from(`ftyp${brands}`)])
  for (const start of [
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    Buffer.from("RIFF\0\0\0\0WEBP"),
    box("heic\0\0\0\0mif1heic"),
    box("mif1\0\0\0\0mif1heic")
  ]) {
    assert.deepEqual(await read(start, block), { takenAt: TAKEN, offset: null, located: false })
  }
  for (const other of [
    Buffer.from("GIF89a"),
    Buffer.from("RIFF\0\0\0\0WAVE"),
    box("isom\0\0\0\0mp42"),
    box("avif\0\0\0\0mif1avif"),
    box("mif1\0\0\0\0mif1avif"),
    Buffer.alloc(0)
  ]) {
    assert.equal(await read(other, block), null)
  }
})

test("a location of zeros or without numbers is none, so the real one can be added", async () => {
  const located = async (...at: [number[], number[]]) => (await read(JPEG, exif([gps(...at)])))!.located
  assert.equal(await located([0, 0, 0], [0, 0, 0]), false)
  assert.equal(await located([0, 0, 0], [11, 0, 0]), true)
  assert.equal((await read(JPEG, exif([[0x8825, [[29, "2026:12:04"]]]])))!.located, false)
})

test("a location the camera wrote in an unusual way is still the photo's own, so none is added", async () => {
  assert.equal((await read(JPEG, exif([gps([48, 8.1, NaN], [11, 34.9, NaN])])))!.located, true)
  for (const little of [true, false]) {
    const block = exif([gps([48, 8, 6], [11, 34, 57])], little, 26)
    assert.equal((await read(JPEG, "Exif\0\0", block))!.located, true)
  }
})

test("the date a photo was digitized counts when the one it was taken at is missing or was never set", async () => {
  const taken = async (...entries: Entry[]) => (await read(JPEG, exif([camera(...entries)])))!.takenAt
  assert.equal(await taken([0x9004, DATE]), TAKEN)
  assert.equal(await taken([0x9003, "0000:00:00 00:00:00"], [0x9004, DATE]), TAKEN)
  assert.equal(await taken([0x9003, "    :  :     :  :  "]), null)
  // Any program may write the date the file last changed, so it doesn't count.
  assert.equal((await read(JPEG, exif([[0x0132, DATE]])))!.takenAt, null)
})

test("a photo that keeps its data only in XMP keeps its location and date", async () => {
  const xmp = `<rdf:Description exif:DateTimeOriginal="2026-12-04T08:52:00+01:00" exif:GPSLatitude="48,8.1N"/>`
  assert.deepEqual(await read(JPEG, xmp), { takenAt: TAKEN, offset: 3600, located: true })
  const nested = `<xmp:CreateDate>2026-12-04T08:52:00</xmp:CreateDate>`
  assert.deepEqual(await read(JPEG, nested), { takenAt: TAKEN, offset: null, located: false })
})

test("a photo with broken data counts as one without", async () => {
  const block = exif([camera([0x9003, DATE]), gps([48, 8, 6], [11, 34, 57])])
  assert.deepEqual(await read(JPEG, block.subarray(0, 60)), NOTHING)
  assert.deepEqual(await read(JPEG, "II*\0\x08\0\0\0\xff"), NOTHING)
  assert.deepEqual(await read(JPEG), NOTHING)
})
