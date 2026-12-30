/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/** A file in a ZIP: where its compressed bytes start is read from its own header when it is opened. */
export type ZipEntry = {
  name: string
  method: number
  /** The CRC-32 of the file's bytes. */
  checksum: number
  compressedSize: number
  headerOffset: number
}

export class NotAZip extends Error {}

const END_SIGNATURE = 0x06054b50
const ENTRY_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50
const END_SIZE = 22
const MAX_COMMENT = 0xffff
const STORED = 0
const DEFLATED = 8

const CRC_TABLE = Int32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  return crc
})

const bytesOf = async (file: Blob, from: number, to: number) => new DataView(await file.slice(from, to).arrayBuffer())

/**
 * The entries of a ZIP from its central directory, so nothing but that is read. Throws `NotAZip` for another file and
 * a plain error for a ZIP that is cut off or broken.
 */
export async function zipEntries(file: Blob): Promise<ZipEntry[]> {
  const tailStart = Math.max(0, file.size - END_SIZE - MAX_COMMENT)
  const tail = await bytesOf(file, tailStart, file.size)
  let end = -1
  for (let at = tail.byteLength - END_SIZE; at >= 0 && end < 0; at--) {
    if (tail.getUint32(at, true) === END_SIGNATURE) end = at
  }
  if (end < 0) {
    const start = await bytesOf(file, 0, 4)
    if (start.byteLength < 4 || start.getUint32(0, true) !== LOCAL_SIGNATURE) throw new NotAZip("Not a ZIP")
    throw new Error("The ZIP is cut off")
  }
  const count = tail.getUint16(end + 10, true)
  const size = tail.getUint32(end + 12, true)
  const offset = tail.getUint32(end + 16, true)
  // ZIP64 marks these as all ones; a Dawarich export stays far below 4 GiB.
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) throw new NotAZip("ZIP64 is not read")
  if (offset + size > file.size) throw new Error("The central directory lies past the end")

  const directory = await bytesOf(file, offset, offset + size)
  const names = new TextDecoder()
  const entries: ZipEntry[] = []
  let at = 0
  for (let i = 0; i < count; i++) {
    if (at + 46 > directory.byteLength || directory.getUint32(at, true) !== ENTRY_SIGNATURE) {
      throw new Error("A central directory entry is broken")
    }
    const nameLength = directory.getUint16(at + 28, true)
    const skip = nameLength + directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true)
    entries.push({
      name: names.decode(new Uint8Array(directory.buffer, directory.byteOffset + at + 46, nameLength)),
      method: directory.getUint16(at + 10, true),
      checksum: directory.getUint32(at + 16, true),
      compressedSize: directory.getUint32(at + 20, true),
      headerOffset: directory.getUint32(at + 42, true)
    })
    at += 46 + skip
  }
  if (at !== size) throw new Error("The central directory holds more than its entries")
  return entries
}

/** Passes a file's bytes on and fails after the last one when they don't match its checksum. */
function checked(checksum: number) {
  let crc = -1
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) {
      for (const byte of chunk) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 255]
      out.enqueue(chunk)
    },
    flush() {
      if (~crc >>> 0 !== checksum) throw new Error("A file in the ZIP is damaged")
    }
  })
}

// A few bytes of a ZIP can inflate to any size, so a manifest or a line past this is refused before it is held whole.
const MAX_HELD = 1024 * 1024

/** An entry's bytes, inflated as they are read; they end in an error when the entry is damaged. */
async function entryStream(file: Blob, entry: ZipEntry): Promise<ReadableStream<Uint8Array>> {
  const local = await bytesOf(file, entry.headerOffset, entry.headerOffset + 30)
  if (local.byteLength < 30 || local.getUint32(0, true) !== LOCAL_SIGNATURE) throw new Error("A file header is broken")
  // The local header's extra field can differ from the central directory's.
  const start = entry.headerOffset + 30 + local.getUint16(26, true) + local.getUint16(28, true)
  const data = file.slice(start, start + entry.compressedSize).stream()
  if (entry.method === STORED) return data.pipeThrough(checked(entry.checksum))
  if (entry.method === DEFLATED) {
    return data.pipeThrough(new DecompressionStream("deflate-raw")).pipeThrough(checked(entry.checksum))
  }
  throw new NotAZip(`Compression method ${entry.method} is not read`)
}

/** An entry's text line by line, without holding more than a line and a chunk. */
export async function* entryLines(file: Blob, entry: ZipEntry, signal?: AbortSignal): AsyncGenerator<string> {
  const reader = (await entryStream(file, entry)).getReader()
  const decoder = new TextDecoder()
  let rest = ""
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      signal?.throwIfAborted()
      const lines = (rest + decoder.decode(chunk.value, { stream: true })).split("\n")
      rest = lines.pop()!
      if (rest.length > MAX_HELD) throw new Error("A line in the ZIP is too long")
      yield* lines
    }
    rest += decoder.decode()
    if (rest) yield rest
  } finally {
    await reader.cancel().catch(() => {})
  }
}

/** A small entry's whole text. */
export async function entryText(file: Blob, entry: ZipEntry): Promise<string> {
  let size = 0
  const limited = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) {
      size += chunk.byteLength
      if (size > MAX_HELD) throw new Error("A file in the ZIP is too large")
      out.enqueue(chunk)
    }
  })
  return new Response((await entryStream(file, entry)).pipeThrough(limited)).text()
}
