/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { randomUUID } from "node:crypto"
import type { Readable } from "node:stream"
import { failure } from "../errors.ts"
import { ask, json, PHOTO_ID } from "./immichClient.ts"

export const MAX_PHOTO_BYTES = 100 * 1024 * 1024
const MAX_HEAD_BYTES = 4096
// As long as a request to this server may take.
const TIMEOUT_MS = 1_200_000

/**
 * What the browser sends in front of a photo's `size` bytes. `takenAt` is the local time it was taken at read as UTC
 * seconds, which Immich uses for a photo that has no date. `location` is only there for a photo without one.
 */
export type Upload = {
  name: string
  size: number
  takenAt: number
  location?: { latitude: number; longitude: number }
}

const incomplete = () => failure(400, "The upload ended early")

async function* chunksOf(body: Readable): AsyncGenerator<Buffer, void> {
  try {
    // Left open when Immich refuses a photo before its end, so the rest can still be taken in.
    yield* body.iterator({ destroyOnReturn: false })
  } catch {
    throw incomplete()
  }
}

/**
 * Hands `use` the JSON in front of the photo, after its length as 4 bytes big-endian, and the photo behind it. What
 * `use` leaves of the body is read and dropped, since some browsers only read an answer once everything is sent.
 */
export async function withUpload<T>(
  body: Readable,
  use: (head: unknown, photo: AsyncIterable<Buffer>) => Promise<T>
): Promise<T> {
  const chunks = chunksOf(body)
  let start: Buffer = Buffer.alloc(0)
  const readTo = async (length: number) => {
    while (start.length < length) {
      const { value, done } = await chunks.next()
      if (done) throw incomplete()
      start = Buffer.concat([start, value])
    }
  }
  try {
    await readTo(4)
    const size = start.readUInt32BE()
    if (size > MAX_HEAD_BYTES) throw failure(400, "The head of the upload is too long")
    await readTo(4 + size)
    const photo = async function* () {
      yield start.subarray(4 + size)
      yield* chunks
    }
    return await use(parsed(start.subarray(4, 4 + size)), photo())
  } finally {
    // Not awaited, since a read that is still open ends only with the next bytes.
    void chunks.return().then(() => body.resume())
  }
}

function parsed(head: Buffer): unknown {
  try {
    return JSON.parse(head.toString())
  } catch {
    return null
  }
}

/** Degrees as XMP writes them, such as `48,8.1N`. */
function degrees(value: number, [positive, negative]: string): string {
  const whole = Math.floor(Math.abs(value))
  const minutes = ((Math.abs(value) - whole) * 60).toFixed(5)
  return `${whole},${minutes}${value < 0 ? negative : positive}`
}

// With the date, or Immich reads one without a time zone as UTC and moves it by the zone of the added location.
const xmpOf = (time: string, { latitude, longitude }: { latitude: number; longitude: number }) =>
  `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:exif="http://ns.adobe.com/exif/1.0/"
 exif:DateTimeOriginal="${time.slice(0, 19)}"
 exif:GPSLatitude="${degrees(latitude, "NS")}" exif:GPSLongitude="${degrees(longitude, "EW")}"/>
</rdf:RDF></x:xmpmeta>`

// As browsers escape a file name in a form.
const quoted = (name: string) => name.replace(/"/g, "%22").replace(/\r/g, "%0D").replace(/\n/g, "%0A")

async function* formOf({ name, size, takenAt, location }: Upload, photo: AsyncIterable<Buffer>, boundary: string) {
  const part = (field: string, head = "") =>
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"${head}\r\n\r\n`)
  const file = (name: string, type: string) => `; filename="${quoted(name)}"\r\nContent-Type: ${type}`
  const end = Buffer.from("\r\n")
  const time = new Date(takenAt * 1000).toISOString()
  // Without the field `filename`, since Immich refuses that one together with an XMP file.
  for (const field of ["fileCreatedAt", "fileModifiedAt"]) yield* [part(field), Buffer.from(time), end]
  if (location) {
    yield* [part("sidecarData", file(`${name}.xmp`, "application/xml")), Buffer.from(xmpOf(time, location)), end]
  }
  yield part("assetData", file(name, "application/octet-stream"))
  let left = size
  for await (const chunk of photo) {
    left -= chunk.length
    if (left < 0) throw failure(400, "The photo is longer than announced")
    yield chunk
  }
  if (left) throw incomplete()
  yield Buffer.from(`\r\n--${boundary}--\r\n`)
}

/**
 * Passes a photo on to Immich as it arrives. A location goes along in an XMP file, so the photo itself stays as it is.
 * One the user's Immich had already changes nothing there and gives its ID.
 */
export async function uploadToImmich(
  address: string,
  key: string,
  upload: Upload,
  photo: AsyncIterable<Buffer>
): Promise<{ id: string }> {
  const boundary = randomUUID()
  const response = await ask(address, "/assets", {
    key,
    stream: { type: `multipart/form-data; boundary=${boundary}`, parts: formOf(upload, photo, boundary) },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  }).catch((error) => {
    // Immich answers 400 for a file it can't use and when the user's storage there is full.
    throw error.statusCode === 404 ? failure(422, "Immich didn't accept this photo") : error
  })
  const { id } = await json<{ id: string }>(response, (body) => PHOTO_ID.test(String(body?.id)))
  return { id }
}
