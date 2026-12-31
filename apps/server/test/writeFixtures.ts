/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/**
 * Writes fixtures/server/v2.json from fixed inputs, so running it again changes nothing. Run with `npm run fixtures`.
 * The encoder here is independent of the browser's decoder, which test/fixtures.test.ts holds to the file.
 */

import { createCipheriv, createHash, hkdfSync } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { deflateRawSync } from "node:zlib"
import { format, resolveConfig } from "prettier"
import { frame } from "../src/history/bytes.ts"
import { codeText } from "../web/src/history/phoneUnlock.ts"
import { derivePasswordKeys } from "../web/src/password/derive.ts"

const OUT = new URL("../../../fixtures/server/v2.json", import.meta.url)
const WORD_LIST = new URL(
  "../../mobile/android/app/src/main/resources/com/Colota/colotaserver/keys/bip39-english.txt",
  import.meta.url
)

const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest()
const fixed = (label: string, length: number) => sha256(`colota/fixtures/${label}`).subarray(0, length)
const base64 = (bytes: Buffer) => bytes.toString("base64")
const derived = (seed: Buffer, info: string) => Buffer.from(hkdfSync("sha256", seed, Buffer.alloc(0), info, 32))

function encrypt(key: Buffer, iv: Buffer, plaintext: Buffer, additionalData: Buffer) {
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(additionalData)
  return Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()])
}

function wordsOf(seed: Buffer) {
  const list = readFileSync(WORD_LIST, "utf8").trim().split("\n")
  const bits = [...seed, sha256(seed)[0]].map((byte) => byte.toString(2).padStart(8, "0")).join("")
  return Array.from({ length: 24 }, (_, i) => list[parseInt(bits.slice(i * 11, i * 11 + 11), 2)]).join(" ")
}

const COLUMNS = [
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
const SUMMARY_COLUMNS = [...COLUMNS, "count", "path"] as const
type Point = Partial<Record<(typeof SUMMARY_COLUMNS)[number], number>>

const UNKNOWN = -(2 ** 31)
const ZONES = ["Europe/Berlin"]
const NOTES = ["Bäckerei"]
const rows = [
  [28800, 525200000, 134050000, 12, 34, 0, UNKNOWN, 87, 1, 0, 0, 1],
  [28860, 525201234, 134052345, 8, 35, 140, 2715, 87, 1, 0, 1, 2],
  [84600, 525210000, 134060000, 25, UNKNOWN, UNKNOWN, UNKNOWN, 54, 2, 0, 0, 3]
]
const pointsOf = (values: number[][], columns: readonly string[] = COLUMNS): Point[] =>
  values.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])))

type Edit = { index: number; gap: number; action: number }

/** FORMATS.md's point encoding: varints, the zone and note lists, each column as zigzag differences, the trip edits. */
function encode(points: Point[], summary: boolean, edits: Edit[], notes = NOTES) {
  const bytes: number[] = []
  const varint = (value: number) => {
    for (; value >= 128; value = Math.floor(value / 128)) bytes.push((value % 128) + 128)
    bytes.push(value)
  }
  const names = (list: string[]) => {
    varint(list.length)
    for (const name of list) {
      const utf8 = Buffer.from(name)
      varint(utf8.length)
      bytes.push(...utf8)
    }
  }
  varint(points.length)
  names(ZONES)
  names(notes)
  for (const column of summary ? SUMMARY_COLUMNS : COLUMNS) {
    let previous = 0
    for (const point of points) {
      const step = (point[column]! - previous) | 0
      varint(((step << 1) ^ (step >> 31)) >>> 0)
      previous = point[column]!
    }
  }
  if (edits.length) {
    varint(edits.length)
    let previous = 0
    for (const { index, gap, action } of edits) {
      varint(index - previous)
      varint(gap)
      varint(action)
      previous = index
    }
  }
  return Buffer.from(bytes)
}

function padded(encoded: Buffer) {
  const compressed = deflateRawSync(encoded)
  let size = 128
  while (size < compressed.length + 4) size *= 2
  const plaintext = Buffer.alloc(size)
  plaintext.writeUInt32BE(compressed.length)
  compressed.copy(plaintext, 4)
  return plaintext
}

const seed = fixed("seed", 32)
const blockKey = derived(seed, "colota/block/v2")
const account = base64(fixed("account", 16))
const device = base64(fixed("device", 16))
const day = 20787
const sealed = (seconds: number) => day * 86_400 + seconds

type BlockFields = { series: string; first: number; last: number; kind: string; replaces: string[]; sealed: number }

function block(name: string, fields: BlockFields, points: Point[], edits: Edit[] = []) {
  const { series, first, last, kind, replaces } = fields
  const header = { v: 2, account, device, series, day, first, last, kind, replaces, sealed: fields.sealed }
  const headerBytes = Buffer.from(JSON.stringify(header))
  const encoded = encode(points, fields.kind === "summary", edits)
  const plaintext = padded(encoded)
  const iv = fixed(`${name}/iv`, 12)
  const additionalData = frame([Buffer.from("colota/block/v2"), headerBytes])
  const bytes = frame([headerBytes, iv, encrypt(blockKey, iv, plaintext, additionalData)])
  return {
    header,
    bytes: base64(bytes),
    hash: base64(sha256(bytes)),
    points,
    zones: ZONES,
    notes: NOTES,
    edits,
    encoded: base64(encoded),
    plaintext: base64(plaintext)
  }
}

// A split a minute into the day and a merge over the gap to the evening.
const edits = [
  { index: 1, gap: 60, action: 1 },
  { index: 2, gap: 55_740, action: 0 }
]

const series = base64(fixed("series", 16))
const sync = block(
  "sync",
  { series, first: 1, last: 2, kind: "sync", replaces: [], sealed: sealed(29_100) },
  pointsOf(rows.slice(0, 2))
)
const dayBlock = block(
  "day",
  { series, first: 1, last: 3, kind: "day", replaces: [sync.hash], sealed: sealed(87_000) },
  pointsOf(rows),
  edits
)
const summary = block(
  "summary",
  {
    series: base64(fixed("summary series", 16)),
    first: 1,
    last: 2 ** 31 - 1,
    kind: "summary",
    replaces: [],
    sealed: sealed(87_000)
  },
  pointsOf(
    rows.map((row, i) => [...row, 1, [0, 2098, 11038][i]]),
    SUMMARY_COLUMNS
  ),
  edits
)

const email = "Anna@Example.com"
// A decomposed ä, so a reader that skips NFC gets another key.
const password = "correct horse battery stäple"
const { loginKey, unlockKey } = derivePasswordKeys(email, password)
const wrapIv = fixed("wrapped-key/iv", 12)
const wrappedKey = Buffer.concat([
  wrapIv,
  encrypt(
    Buffer.from(unlockKey, "base64"),
    wrapIv,
    seed,
    frame([Buffer.from("colota/wrapped-key/v2"), Buffer.from(account, "base64")])
  )
])

const id = "3b9f6c1e-7a24-4d58-9c0b-5e1f2a6d8c47"
const unlockKeyBytes = fixed("unlock/key", 32)
const unlockIv = fixed("unlock/iv", 12)
const answer = Buffer.concat([
  unlockIv,
  encrypt(unlockKeyBytes, unlockIv, seed, frame([Buffer.from("colota/phone-unlock/v2"), Buffer.from(id)]))
])

// A live link shares the morning's two points, without their note and outside the history's upload numbers.
const liveId = fixed("live/id", 16)
const liveKey = fixed("live/key", 32)
const liveIv = fixed("live/iv", 12)
const livePoints = pointsOf(rows.slice(0, 2).map((row) => [...row.slice(0, 10), 0, UNKNOWN]))
const liveHeader = { v: 1, link: base64(liveId), day, sealed: sealed(28_900) }
const liveHeaderBytes = Buffer.from(JSON.stringify(liveHeader))
const liveEncoded = encode(livePoints, false, [], [])
const livePlaintext = padded(liveEncoded)
const liveBytes = frame([
  liveHeaderBytes,
  liveIv,
  encrypt(liveKey, liveIv, livePlaintext, frame([Buffer.from("colota/live/v1"), liveHeaderBytes]))
])

// The phone tracks, but Android still optimizes its battery use and 312 points wait since a minute after eight.
const statusId = "6f1c2a9e-4b3d-4e8a-9f21-7c5d0b8e3a14"
const statusFields = {
  sealed: sealed(29_100),
  model: "Pixel 7",
  android: "16",
  app: "1.23.0",
  tracking: true,
  locationOn: true,
  locationAlways: true,
  locationPrecise: true,
  batteryOptimized: true,
  unsent: 312,
  unsentSince: sealed(28_860)
}
const statusPlaintext = Buffer.alloc(512, " ")
statusPlaintext.write(JSON.stringify(statusFields))
const statusIv = fixed("status/iv", 12)
const status = Buffer.concat([
  statusIv,
  encrypt(blockKey, statusIv, statusPlaintext, frame([Buffer.from("colota/device-status/v1"), Buffer.from(statusId)]))
])

// Home, where the day's first points are, and the bakery its note names, kept apart though their circles overlap,
// as the browser seals the account's places.
const placesFields = {
  places: [
    {
      id: fixed("places/home", 16).toString("base64url"),
      name: "Home",
      lat: 525200000,
      lon: 134050000,
      radius: 75,
      added: sealed(29_000)
    },
    {
      id: fixed("places/bakery", 16).toString("base64url"),
      name: "Bäckerei",
      lat: 525210000,
      lon: 134060000,
      radius: 50,
      added: sealed(29_060)
    }
  ],
  apart: [[fixed("places/home", 16).toString("base64url"), fixed("places/bakery", 16).toString("base64url")]]
}
const placesPlaintext = Buffer.alloc(1024, " ")
placesPlaintext.write(JSON.stringify(placesFields))
const placesIv = fixed("places/iv", 12)
const places = Buffer.concat([
  placesIv,
  encrypt(blockKey, placesIv, placesPlaintext, frame([Buffer.from("colota/places/v1")]))
])

// The browser took back both of the app's edits of the day: a merge over its split and none over its merge.
const tripEditsFields = {
  edits: [
    { before: sealed(28_800), after: sealed(28_860), action: 0, at: sealed(85_000) },
    { before: sealed(28_860), after: sealed(84_600), action: 2, at: sealed(85_060) }
  ]
}
const tripEditsPlaintext = Buffer.alloc(1024, " ")
tripEditsPlaintext.write(JSON.stringify(tripEditsFields))
const tripEditsIv = fixed("trip-edits/iv", 12)
const tripEdits = Buffer.concat([
  tripEditsIv,
  encrypt(blockKey, tripEditsIv, tripEditsPlaintext, frame([Buffer.from("colota/trip-edits/v1")]))
])

// The account's Immich API key. `photos` has no entries yet.
const photosFields = { key: fixed("photos/key", 32).toString("base64url"), photos: [] }
const photosPlaintext = Buffer.alloc(1024, " ")
photosPlaintext.write(JSON.stringify(photosFields))
const photosIv = fixed("photos/iv", 12)
const photos = Buffer.concat([
  photosIv,
  encrypt(blockKey, photosIv, photosPlaintext, frame([Buffer.from("colota/photos/v1")]))
])

// The user hid a photo in Colota, turned photos off at the first place, added a photo to it and wants no location added
// to uploaded photos.
const photoChoicesFields = {
  addLocation: false,
  choices: [
    { hidden: "8a3f5c1e-2b47-4d90-a6c8-1f7e9b0d2c34" },
    { photosOff: placesFields.places[0].id },
    { added: "0b9d1c2e-7f36-4a58-8e21-5c4d3b2a1f60", place: placesFields.places[0].id, month: "2026-12" }
  ]
}
const photoChoicesPlaintext = Buffer.alloc(1024, " ")
photoChoicesPlaintext.write(JSON.stringify(photoChoicesFields))
const photoChoicesIv = fixed("photo-choices/iv", 12)
const photoChoices = Buffer.concat([
  photoChoicesIv,
  encrypt(blockKey, photoChoicesIv, photoChoicesPlaintext, frame([Buffer.from("colota/photo-choices/v1")]))
])

// The browser moved the day's second point to the trash, and with another entry the whole date, which its last point lies after.
const trash = [
  { id: "5d0c7a4e-1b7f-4c36-9a52-6e8d3f2b1c90", kind: "point", zone: ZONES[0], ranges: [[28_860, 28_860].map(sealed)] },
  { id: "c2f9e1d8-3a64-4b05-8d17-90ab4c5e6f71", kind: "days", from: "2026-11-30", to: "2026-11-30" }
].map(({ id, ...entry }) => {
  const fields = { ...entry, points: entry.kind === "days" ? 2 : 1 }
  const plaintext = Buffer.alloc(1024, " ")
  plaintext.write(JSON.stringify(fields))
  const iv = fixed(`trash/${id}/iv`, 12)
  const context = frame([Buffer.from("colota/trash/v1"), Buffer.from(id)])
  const bytes = Buffer.concat([iv, encrypt(blockKey, iv, plaintext, context)])
  return { id, fields, plaintext: base64(plaintext), bytes: base64(bytes) }
})

const fixture = {
  day,
  account,
  device,
  seed: {
    words: wordsOf(seed),
    seed: base64(seed),
    block: base64(blockKey),
    keyCheck: base64(derived(seed, "colota/key-check/v2"))
  },
  blocks: [sync, dayBlock, summary],
  password: { email, password, loginKey, unlockKey, wrappedKey: base64(wrappedKey) },
  unlock: { id, key: base64(unlockKeyBytes), code: codeText(id, unlockKeyBytes), sealed: base64(answer) },
  live: {
    id: base64(liveId),
    key: base64(liveKey),
    link: `#live=${liveId.toString("base64url")}.${liveKey.toString("base64url")}`,
    header: liveHeader,
    bytes: base64(liveBytes),
    points: livePoints,
    zones: ZONES,
    notes: [],
    encoded: base64(liveEncoded),
    plaintext: base64(livePlaintext)
  },
  status: { id: statusId, fields: statusFields, plaintext: base64(statusPlaintext), bytes: base64(status) },
  places: { fields: placesFields, plaintext: base64(placesPlaintext), bytes: base64(places) },
  tripEdits: { fields: tripEditsFields, plaintext: base64(tripEditsPlaintext), bytes: base64(tripEdits) },
  photos: { fields: photosFields, plaintext: base64(photosPlaintext), bytes: base64(photos) },
  photoChoices: {
    fields: photoChoicesFields,
    plaintext: base64(photoChoicesPlaintext),
    bytes: base64(photoChoices)
  },
  trash
}

writeFileSync(OUT, await format(JSON.stringify(fixture), { ...(await resolveConfig(OUT)), parser: "json" }))
