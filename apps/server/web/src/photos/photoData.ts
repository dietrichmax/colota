/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Bytes } from "../history/bytes.ts"

/** What a photo's file says about itself. `takenAt` is the camera's local time read as UTC seconds. */
export type PhotoData = {
  takenAt: number | null
  /** How far the camera's clock was ahead of UTC in seconds, null when the file doesn't say. */
  offset: number | null
  located: boolean
}

const NOTHING: PhotoData = { takenAt: null, offset: null, located: false }

const ascii = (bytes: Bytes, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))

const HEIC_BRANDS = ["heic", "heix", "heim", "heis", "hevc", "mif1", "msf1"]

/** Whether the bytes begin as a JPEG, PNG, WebP or HEIC does. An AVIF begins as a HEIC but names its own brand. */
function isPhoto(bytes: Bytes): boolean {
  if (ascii(bytes, 0, 3) === "\xff\xd8\xff" || ascii(bytes, 0, 4) === "\x89PNG") return true
  if (ascii(bytes, 0, 4) === "RIFF") return ascii(bytes, 8, 12) === "WEBP"
  return (
    ascii(bytes, 4, 8) === "ftyp" &&
    HEIC_BRANDS.includes(ascii(bytes, 8, 12)) &&
    !ascii(bytes, 8, Math.min(bytes[3], 64)).includes("avif")
  )
}

/** Where `text` first is in `bytes`, or -1. */
function find(bytes: Bytes, text: string): number {
  const first = text.charCodeAt(0)
  for (let at = bytes.indexOf(first); at >= 0; at = bytes.indexOf(first, at + 1)) {
    if (ascii(bytes, at, at + text.length) === text) return at
  }
  return -1
}

/**
 * Where the EXIF data starts, or -1. All four formats hold the same block, so no container has to be read. It is found
 * behind its name, or by its first eight bytes: the byte order and an index that follows at once, as cameras write it.
 */
function exifStart(bytes: Bytes): number {
  const named = find(bytes, "Exif\0\0") + 6
  if (named >= 6 && ["II*\0", "MM\0*"].includes(ascii(bytes, named, named + 4))) return named
  const starts = [find(bytes, "II*\0\x08\0\0\0"), find(bytes, "MM\0*\0\0\0\x08")].filter((at) => at >= 0)
  return starts.length ? Math.min(...starts) : -1
}

type Values = { text: string; numbers: number[] }

/** Reads the EXIF block at `start`. Throws a `RangeError` where it points outside the file. */
function exifReader(bytes: Bytes, start: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, bytes.length - start)
  const little = view.getUint8(0) === 0x49
  const u16 = (at: number) => view.getUint16(at, little)
  const u32 = (at: number) => view.getUint32(at, little)

  /** The texts, whole numbers and fractions of the index at `at` by tag. */
  function index(at: number): Map<number, Values> {
    const values = new Map<number, Values>()
    for (let entry = at + 2; entry < at + 2 + u16(at) * 12; entry += 12) {
      const [tag, type, count] = [u16(entry), u16(entry + 2), u32(entry + 4)]
      if (type === 2) {
        const text = start + (count > 4 ? u32(entry + 8) : entry + 8)
        values.set(tag, { text: ascii(bytes, text, text + Math.min(count, 64)), numbers: [] })
      } else if (type === 4 || type === 13) values.set(tag, { text: "", numbers: [u32(entry + 8)] })
      else if (type === 5 || type === 10) {
        const from = u32(entry + 8)
        const numbers = Array.from({ length: Math.min(count, 3) }, (_, i) => u32(from + i * 8) / u32(from + i * 8 + 4))
        values.set(tag, { text: "", numbers })
      }
    }
    return values
  }
  return { index, first: u32(4) }
}

const DATE = /^(\d{4})[:-](0[1-9]|1[0-2])[:-](0[1-9]|[12]\d|3[01])[ T]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?/

function secondsOf(text = ""): number | null {
  const [, year, month, day, hour, minute, second = 0] = (DATE.exec(text) ?? []).map(Number)
  // Cameras without a set clock write the year 0.
  return year >= 1800 ? Date.UTC(year, month - 1, day, hour, minute, second || 0) / 1000 : null
}

function offsetOf(text = ""): number | null {
  const [, sign, hours, minutes] = /([+-])(\d\d):(\d\d)/.exec(text) ?? []
  return sign ? Number(`${sign}1`) * (Number(hours) * 3600 + Number(minutes) * 60) : null
}

function readExif(bytes: Bytes): PhotoData {
  const start = exifStart(bytes)
  if (start < 0) return NOTHING
  const { index, first } = exifReader(bytes, start)
  const main = index(first)
  const [camera, gps] = [0x8769, 0x8825].map((tag) => {
    const at = main.get(tag)?.numbers[0]
    return at ? index(at) : new Map<number, Values>()
  })
  // When the photo was taken, or else digitized, each with the tag of its offset.
  const [date, zone] = secondsOf(camera.get(0x9003)?.text) !== null ? [0x9003, 0x9011] : [0x9004, 0x9012]
  const degrees = [2, 4].map((tag) => gps.get(tag)?.numbers ?? [NaN])
  return {
    takenAt: secondsOf(camera.get(date)?.text),
    offset: offsetOf(camera.get(zone)?.text),
    // Some cameras leave the minutes or seconds unset. Phones that may not use the location write zeros.
    located: degrees.every(([whole]) => Number.isFinite(whole)) && degrees.flat().some((value) => value > 0)
  }
}

/** Programs such as Lightroom can keep the date and the location in XMP, a text in the file, and not in EXIF. */
function readXmp(bytes: Bytes): PhotoData {
  for (const name of ["exif:DateTimeOriginal", "xmp:CreateDate"]) {
    const at = find(bytes, name)
    const text = at < 0 ? "" : ascii(bytes, at + name.length, at + name.length + 40).replace(/^[=">\s]+/, "")
    const takenAt = secondsOf(text)
    if (takenAt !== null) return { takenAt, offset: offsetOf(text), located: find(bytes, "exif:GPSLatitude") >= 0 }
  }
  return { takenAt: null, offset: null, located: find(bytes, "exif:GPSLatitude") >= 0 }
}

/** When a JPEG, HEIC, PNG or WebP was taken and whether it has a location, or null for any other file. */
export async function readPhotoData(file: Blob): Promise<PhotoData | null> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!isPhoto(bytes)) return null
  let exif = NOTHING
  try {
    exif = readExif(bytes)
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
  }
  if (exif.takenAt !== null && exif.located) return exif
  const xmp = readXmp(bytes)
  const located = exif.located || xmp.located
  return exif.takenAt !== null ? { ...exif, located } : { ...xmp, located }
}
