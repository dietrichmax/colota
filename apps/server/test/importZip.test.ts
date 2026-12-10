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

test("a ZIP with a comment after its directory still opens", async () => {
  const file = zipOf([{ name: "a.txt", text: "a" }], "written by an archiver")

  assert.deepEqual(
    (await zipEntries(file)).map((entry) => entry.name),
    ["a.txt"]
  )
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
