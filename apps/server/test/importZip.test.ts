import assert from "node:assert/strict"
import { test } from "node:test"
import { entryLines, entryText, NotAZip, zipEntries } from "../web/src/import/zip.ts"
import { zipOf } from "./zip.ts"

const lines = (count: number) => Array.from({ length: count }, (_, i) => `{"line":${i}}`)

test("a deflated entry comes back line by line, whole across the chunks it inflates in", async () => {
  const written = lines(20_000)
  const file = zipOf([{ name: "points/2024-01.jsonl", text: written.join("\n") + "\n" }])

  const [entry] = await zipEntries(file)
  const read: string[] = []
  for await (const line of entryLines(file, entry)) read.push(line)

  assert.equal(entry.name, "points/2024-01.jsonl")
  assert.deepEqual(read, written)
})

test("a stored entry reads as it was written, and a last line without a line break is kept", async () => {
  const file = zipOf([
    { name: "manifest.json", text: '{"format_version":1}', stored: true },
    { name: "points/a.jsonl", text: "one\ntwo", stored: true }
  ])

  const [manifest, points] = await zipEntries(file)
  const read: string[] = []
  for await (const line of entryLines(file, points)) read.push(line)

  assert.equal(await entryText(file, manifest), '{"format_version":1}')
  assert.deepEqual(read, ["one", "two"])
})

test("a manifest or a line that inflates past 1 MiB is refused, since a few bytes of a ZIP inflate to any size", async () => {
  const MIB = 1024 * 1024
  const file = zipOf([
    { name: "manifest.json", text: " ".repeat(MIB) },
    { name: "large.json", text: " ".repeat(MIB + 1) },
    { name: "points/a.jsonl", text: "{}\n" + "x".repeat(2 * MIB) }
  ])
  const [manifest, large, points] = await zipEntries(file)

  assert.equal((await entryText(file, manifest)).length, MIB)
  await assert.rejects(entryText(file, large), /too large/)
  await assert.rejects(async () => {
    for await (const _ of entryLines(file, points));
  }, /too long/)
})

test("a ZIP with a comment after its directory still opens", async () => {
  const file = zipOf([{ name: "a.txt", text: "a" }], "written by an archiver")

  assert.deepEqual(
    (await zipEntries(file)).map((entry) => entry.name),
    ["a.txt"]
  )
})

/** The file's bytes after `change`. */
async function changed(file: Blob, change: (bytes: Buffer) => Buffer | void): Promise<Blob> {
  const bytes = Buffer.from(await file.arrayBuffer())
  return new Blob([Uint8Array.from(change(bytes) ?? bytes)])
}

async function readAll(file: Blob): Promise<string[]> {
  const read: string[] = []
  for (const entry of await zipEntries(file)) for await (const line of entryLines(file, entry)) read.push(line)
  return read
}

test("a changed byte fails the entry, though it still reads as text", async () => {
  // Too short to repeat, so deflate keeps the text's bytes nearly as they are and still inflates.
  const deflated = zipOf([{ name: "a.jsonl", text: "48.137154" }])
  const flipped = await changed(deflated, (bytes) => void (bytes[30 + "a.jsonl".length + 3] ^= 4))
  await assert.rejects(readAll(flipped), /damaged/)

  const stored = zipOf([{ name: "a.jsonl", text: '{"latitude":48.137154}', stored: true }])
  assert.deepEqual(await readAll(stored), ['{"latitude":48.137154}'])
  const broken = await changed(stored, (bytes) => void (bytes[bytes.indexOf("137154")] ^= 1))
  await assert.rejects(readAll(broken), /damaged/)
  await assert.rejects(entryText(broken, (await zipEntries(broken))[0]), /damaged/)
})

test("a ZIP cut off by a broken download is told apart from a file that isn't a ZIP", async () => {
  const whole = zipOf([{ name: "a.jsonl", text: lines(2_000).join("\n") }])

  for (const size of [whole.size - 5, Math.floor(whole.size / 2), 40]) {
    await assert.rejects(zipEntries(whole.slice(0, size)), (error) => !(error instanceof NotAZip))
  }
})

test("a ZIP with a piece missing in the middle is broken, whether its directory moved a little or past the end", async () => {
  const whole = zipOf([{ name: "a.jsonl", text: lines(2_000).join("\n") }])

  for (const missing of [4, 400]) {
    const torn = await changed(whole, (bytes) => Buffer.concat([bytes.subarray(0, 100), bytes.subarray(100 + missing)]))
    await assert.rejects(zipEntries(torn), (error) => !(error instanceof NotAZip))
  }
})

test("a ZIP whose end names fewer files than its directory holds is broken, so no file is left out unseen", async () => {
  const whole = zipOf([
    { name: "a.jsonl", text: "one" },
    { name: "b.jsonl", text: "two" }
  ])
  const fewer = await changed(whole, (bytes) => void bytes.writeUInt16LE(1, bytes.length - 12))

  await assert.rejects(zipEntries(fewer), /more than its entries/)
})

test("a file that isn't a ZIP is refused before anything is read from it", async () => {
  await assert.rejects(zipEntries(new Blob(["{}\n{}"])), NotAZip)
})

test("a ZIP64 archive is refused, since its sizes don't fit the fields read", async () => {
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0xffff, 8)
  end.writeUInt16LE(0xffff, 10)
  end.writeUInt32LE(0xffffffff, 12)
  end.writeUInt32LE(0xffffffff, 16)

  await assert.rejects(zipEntries(new Blob([end])), NotAZip)
})

test("a stop while reading ends the lines at once", async () => {
  const file = zipOf([{ name: "a.jsonl", text: lines(20_000).join("\n") }])
  const [entry] = await zipEntries(file)
  const stop = new AbortController()
  stop.abort()

  await assert.rejects(async () => {
    for await (const line of entryLines(file, entry, stop.signal)) assert.ok(line)
  })
})
