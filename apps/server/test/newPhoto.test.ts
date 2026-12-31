import assert from "node:assert/strict"
import { test } from "node:test"
import type { NamedPlace } from "../../../packages/shared/src/places.ts"
import { newPhotoText } from "../web/src/components/features/photos/uploadText.ts"
import { RequestError } from "../web/src/api/request.ts"
import type { Point } from "../web/src/history/points.ts"
import { readNewPhoto } from "../web/src/photos/newPhoto.ts"

const cafe = { id: "AAAAAAAAAAAAAAAAAAAAAg", name: "Café", latitude: 48.13, longitude: 11.59, radius: 50 } as NamedPlace
const CENTRE = { latitude: 48.13, longitude: 11.59 }
const STUDIO = { latitude: 48.2, longitude: 11.5 }

const DATED = `<x exif:DateTimeOriginal="2026-12-04T08:52:00"/>`
const LOCATED = `<x exif:GPSLatitude="48,8N"/>`
const fileOf = (data: string) =>
  new File([new Uint8Array([0xff, 0xd8, 0xff]), data], "photo.jpg", { lastModified: Date.UTC(2020, 0, 5, 12) })
const pointAt = (time: string) =>
  ({ at: Date.parse(`2026-12-04T${time}Z`) / 1000, lat: 48.2e7, lon: 11.5e7, zoneName: "UTC" }) as Point
const track = async () => [pointAt("08:50:00"), pointAt("08:55:00")]

const read = (data: string, points: (date: string) => Promise<Point[]> = track, adds = true) =>
  readNewPhoto(fileOf(data), cafe, adds, points)

test("a photo without a location gets the one the user was at", async () => {
  const photo = await read(DATED)
  assert.deepEqual(photo!.location, { from: "track", at: STUDIO })
  assert.match(newPhotoText(photo!, "Café"), /where you were at 0?8:52/)
})

test("without a track for its time, or without a date, it gets the centre of the place", async () => {
  const noTrack = await read(DATED, async () => [])
  assert.deepEqual(noTrack!.location, { from: "centre", at: CENTRE })
  assert.match(newPhotoText(noTrack!, "Café"), /your history has none for that time\. Colota adds the center of Café/)

  // The file's date says when it was copied, not where the user was.
  const noDate = await read("", () => assert.fail("The history was read"))
  assert.deepEqual([noDate!.location, noDate!.fileDate], [{ from: "centre", at: CENTRE }, true])
  assert.match(newPhotoText(noDate!, "Café"), /no date/)
})

test("a location in the photo stays, and none is added when the user turned that off", async () => {
  const unread = () => assert.fail("The history was read")
  assert.deepEqual((await read(DATED + LOCATED, unread))!.location, { from: "own" })
  assert.deepEqual((await read(DATED, unread, false))!.location, { from: "none" })
})

test("a history that couldn't be loaded is not taken for one without a track", async () => {
  const photo = await read(DATED, () => Promise.reject(new Error("offline")))
  assert.deepEqual(photo!.location, { from: "unread", limit: null })
  const limited = new RequestError("GET /api/days", { status: 429, retryAfterSeconds: 120 })
  assert.deepEqual((await read(DATED, () => Promise.reject(limited)))!.location, {
    from: "unread",
    limit: { kind: "limited", retryAfterSeconds: 120 }
  })
})

test("the date of the file is the one the browser shows", async () => {
  const { TZ } = process.env
  process.env.TZ = "America/Los_Angeles"
  assert.equal((await read(""))!.takenAt, Date.UTC(2020, 0, 5, 4) / 1000)
  if (TZ === undefined) delete process.env.TZ
  else process.env.TZ = TZ
})

test("a file that is no photo is left out", async () => {
  assert.equal(await readNewPhoto(new File(["%PDF-1.7"], "photo.jpg"), cafe, true, track), null)
})
