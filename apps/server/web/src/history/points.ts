/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type Bytes, concat, frame, jsonOf, text, unframe } from "./bytes.ts"
import type { BoundaryAction } from "../../../../../packages/shared/src/trips.ts"

export const COLUMNS = [
  "time",
  "lat",
  "lon",
  "accuracy",
  "altitude",
  "speed",
  "bearing",
  "battery",
  "batteryStatus",
  "zone",
  "note",
  "upload"
] as const

export const SUMMARY_COLUMNS = [...COLUMNS, "count", "path"] as const

type Columns = Record<(typeof COLUMNS)[number], number>
export type Decoded = Columns & { count?: number; path?: number }
/** An unknown value. */
export const UNKNOWN = -(2 ** 31)

/** A trip edit at the boundary before a point: the time of the point before it, in Unix seconds, and the action. */
type Edit = { before: number; action: BoundaryAction }

/** A trip edit as a block encodes it: the index of the point after the boundary, the seconds back to the one before. */
export type EncodedEdit = { index: number; gap: number; action: BoundaryAction }

/**
 * A summary block's point also says how many points it stands for and the length in meters of the path from the point
 * before it, which the first point of a block leaves out. A point a trip edit starts or joins a trip at carries it.
 */
export type Point = Columns & {
  at: number
  zoneName: string
  noteText: string | null
  count?: number
  path?: number
  edit?: Edit
}

// Text as the app reads it: a leading byte order mark stays and broken UTF-8 is refused.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })

/**
 * The encoded points of a block, read as FORMATS.md describes them. Throws on anything else, so a broken block can't
 * hang or exhaust the tab.
 */
export function decodePoints(
  encoded: Uint8Array,
  summary = false
): { zones: string[]; notes: string[]; points: Decoded[]; edits: EncodedEdit[] } {
  const columns = summary ? SUMMARY_COLUMNS : COLUMNS
  let at = 0
  const varint = () => {
    let value = 0
    // A 32-bit value takes at most five bytes, the fifth holding its top four bits.
    for (let shift = 0; shift <= 28; shift += 7) {
      if (at >= encoded.length) throw new Error("The points end too early")
      const byte = encoded[at++]
      value += (byte & 127) * 2 ** shift
      if (byte < 128 && (shift < 28 || byte < 16)) return value
    }
    throw new Error("A number in the points is too long")
  }
  const left = () => encoded.length - at
  const strings = () => {
    const total = varint()
    if (total > left()) throw new Error("A list in the points is too long")
    return Array.from({ length: total }, () => {
      const length = varint()
      if (length > left()) throw new Error("A name in the points is too long")
      at += length
      return utf8.decode(encoded.subarray(at - length, at))
    })
  }
  const count = varint()
  const [zones, notes] = [strings(), strings()]
  // Each point takes at least one byte per column.
  if (count * columns.length > left()) throw new Error("The points end too early")
  const points = Array.from({ length: count }, () => ({}) as Decoded)
  for (const column of columns) {
    let previous = 0
    for (const point of points) {
      const zigzag = varint()
      previous = (previous + (zigzag % 2 ? -(zigzag + 1) / 2 : zigzag / 2)) | 0
      point[column] = previous
    }
  }
  const within = (value: number, last: number) => value >= 0 && value <= last
  for (const { time, zone, note } of points) {
    if (!within(time, 86_399) || !within(zone, zones.length - 1) || !within(note, notes.length)) {
      throw new Error("A point lies outside its day or names no zone or note")
    }
  }
  const edits: EncodedEdit[] = []
  // A block sealed without trip edits may end here.
  if (left()) {
    const total = varint()
    // Each edit takes at least three bytes.
    if (total * 3 > left()) throw new Error("The trip edits end too early")
    let index = 0
    for (let i = 0; i < total; i++) {
      const step = varint()
      index += step
      const [gap, action] = [varint(), varint()]
      if ((i > 0 && step === 0) || index >= count || gap === 0 || gap >= 2 ** 31 || (action !== 0 && action !== 1)) {
        throw new Error("A trip edit names no boundary")
      }
      edits.push({ index, gap, action })
    }
  }
  if (left()) throw new Error("The points are longer than their count")
  return { zones, notes, points, edits }
}

/** How many recorded points these stand for. */
export const countOf = (points: Point[]) => points.reduce((sum, point) => sum + (point.count ?? 1), 0)

export const MIN_PLAINTEXT = 128
export const MAX_PLAINTEXT = 1024 * 1024
// Above a day of points at one per second, far below what a deflate bomb would make of a 1 MiB block.
export const MAX_ENCODED = 8 * 1024 * 1024

async function inflate(compressed: Bytes): Promise<Bytes> {
  const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    total += chunk.value.length
    if (total > MAX_ENCODED) {
      await reader.cancel()
      throw new Error("The points are too big")
    }
    chunks.push(chunk.value)
  }
  return concat(...chunks)
}

/** The encoded points of a block's plaintext, which `pack` in seal.ts makes. Throws on a size or padding it doesn't. */
export async function unpack(plaintext: Bytes): Promise<Bytes> {
  const size = plaintext.length
  if (size < MIN_PLAINTEXT || size > MAX_PLAINTEXT || size & (size - 1)) throw new Error("Not a padded size")
  const end = 4 + new DataView(plaintext.buffer, plaintext.byteOffset).getUint32(0)
  if (end > size) throw new Error("The compressed points end too early")
  if (plaintext.subarray(end).some((byte) => byte !== 0)) throw new Error("The padding isn't zero")
  return inflate(plaintext.subarray(4, end))
}

export const BLOCK_LABEL = text.encode("colota/block/v2")

/** A block's points; throws when it doesn't open under the key. A live block opens under its link's key and label. */
export async function openBlock(blockKey: CryptoKey, block: Bytes, label = BLOCK_LABEL): Promise<Point[]> {
  const [header, iv, sealed] = unframe(block, 3)
  if (iv.length !== 12) throw new Error("Not an IV of 12 bytes")
  const { day, kind } = jsonOf<{ day: number; kind?: string }>(header)
  const additionalData = frame([label, header])
  const plaintext = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData }, blockKey, sealed)
  )
  const { zones, notes, points, edits } = decodePoints(await unpack(plaintext), kind === "summary")
  const editAt = new Map(edits.map((edit) => [edit.index, edit]))
  // The first point's path starts in the day before, so the reader measures that step itself.
  return points.map(({ path, ...point }, i) => {
    const at = day * 86_400 + point.time
    const edit = editAt.get(i)
    return {
      ...point,
      ...(path !== undefined && i > 0 && { path: path / 100 }),
      at,
      zoneName: zones[point.zone],
      noteText: point.note ? notes[point.note - 1] : null,
      ...(edit && { edit: { before: at - edit.gap, action: edit.action } })
    }
  })
}

const knownZones = new Map<string, string>()

/** The point's zone, or UTC for a zone newer than the browser's time zone data, so the point isn't lost. */
export function zoneOf({ zoneName }: Pick<Point, "zoneName">): string {
  let zone = knownZones.get(zoneName)
  if (!zone) {
    try {
      new Intl.DateTimeFormat(undefined, { timeZone: zoneName })
      zone = zoneName
    } catch {
      zone = "UTC"
    }
    knownZones.set(zoneName, zone)
  }
  return zone
}

const dateFormats = new Map<string, Intl.DateTimeFormat>()

/** The local date of a point in its own zone, as YYYY-MM-DD: the day FORMATS.md says it belongs to. */
export function localDate(point: Pick<Point, "at" | "zoneName">): string {
  let format = dateFormats.get(point.zoneName)
  if (!format) {
    const options = { year: "numeric", month: "2-digit", day: "2-digit", timeZone: zoneOf(point) } as const
    format = new Intl.DateTimeFormat("en-CA", options)
    dateFormats.set(point.zoneName, format)
  }
  return format.format(point.at * 1000)
}

/**
 * `localDate` for many points at once. Every zone's offset is a whole number of quarter hours, so all points of a
 * quarter hour share a date. Kept per call, so no trace of the points outlives it.
 */
export function dateReader(): (point: Point) => string {
  const seen = new Map<string, string>()
  return (point) => {
    const key = `${point.zoneName}/${Math.floor(point.at / 900)}`
    let date = seen.get(key)
    if (!date) seen.set(key, (date = localDate(point)))
    return date
  }
}
