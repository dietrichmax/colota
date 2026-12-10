import { crc32, deflateRawSync } from "node:zlib"

export type ZipFileEntry = { name: string; text: string; stored?: boolean }

const u16 = (value: number) => Buffer.from([value & 0xff, value >>> 8])
const u32 = (value: number) => {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32LE(value >>> 0)
  return bytes
}

/** A ZIP as an archiver writes one: each entry deflated unless `stored`, then the central directory and its end. */
export function zipOf(entries: ZipFileEntry[], comment = ""): Blob {
  const parts: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name)
    const raw = Buffer.from(entry.text)
    const data = entry.stored ? raw : deflateRawSync(raw)
    const method = entry.stored ? 0 : 8
    const fields = [u16(method), u16(0), u16(0), u32(crc32(raw)), u32(data.length), u32(raw.length), u16(name.length)]
    const local = Buffer.concat([u32(0x04034b50), u16(20), u16(0), ...fields, u16(0), name])
    directory.push(
      Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(0), ...fields, u16(0), u16(0), u16(0), u16(0)])
    )
    directory.push(Buffer.concat([u32(0), u32(offset), name]))
    parts.push(local, data)
    offset += local.length + data.length
  }
  const central = Buffer.concat(directory)
  const end = Buffer.concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(entries.length),
    u16(entries.length),
    u32(central.length),
    u32(offset),
    u16(Buffer.byteLength(comment)),
    Buffer.from(comment)
  ])
  return new Blob([Uint8Array.from(Buffer.concat([...parts, central, end]))])
}
