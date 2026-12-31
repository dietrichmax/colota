import assert from "node:assert/strict"
import { test } from "node:test"
import type { NamedPlace } from "../../../packages/shared/src/places.ts"
import type { Photo } from "../web/src/api/immich.ts"
import { photosAroundVisits, photosOfMonth } from "../web/src/photos/photosToAdd.ts"
import type { Visit } from "../web/src/places/visits.ts"

const cafe: NamedPlace = {
  id: "AAAAAAAAAAAAAAAAAAAAAg",
  name: "Café",
  latitude: 48.13,
  longitude: 11.59,
  radius: 50,
  added: 1_796_000_000
}

/** At the café on 11 December 2026 between two UTC times. */
const visit = (from: string, to: string): Visit => ({
  kind: "stay",
  start: Date.parse(`2026-12-11T${from}:00Z`) / 1000,
  end: Date.parse(`2026-12-11T${to}:00Z`) / 1000,
  startZone: "UTC",
  endZone: "UTC",
  latitude: cafe.latitude,
  longitude: cafe.longitude,
  name: cafe.name,
  place: null,
  date: "2026-12-11",
  before: null
})
const morning = visit("08:00", "09:00")
const noon = visit("10:30", "11:00")

const photo = (at: string, camera = true): Photo => ({ id: at, takenAt: Date.parse(`${at}:00Z`) / 1000, camera })
/** Some metres north of the café; a degree of latitude is 111.2 km. */
const north = (photo: Photo, meters: number): Photo => ({
  ...photo,
  latitude: cafe.latitude + meters / 111_195,
  longitude: cafe.longitude
})

const found = (photos: Photo[], leaveOut = (_: string) => false, month = "2026-12") =>
  photosAroundVisits(cafe, [noon, morning], new Map([[month, photos]]), leaveOut).map(({ visit, photos }) => [
    visit === noon ? "noon" : "morning",
    photos.map(({ id }) => id.slice(11))
  ])

test("photos up to an hour before or after a visit are suggested, each at the nearest one", () => {
  const at = (...times: string[]) => times.map((time) => photo(`2026-12-11T${time}`))
  assert.deepEqual(found(at("06:59", "07:00", "09:40", "09:50", "12:00", "12:01")), [
    ["noon", ["12:00", "09:50"]],
    ["morning", ["09:40", "07:00"]]
  ])
})

test("a photo up to 500 m outside the circle is suggested, one without a location only with a camera named", () => {
  const taken = photo("2026-12-11T08:30", false)
  assert.equal(found([north(taken, 545)]).length, 1)
  assert.equal(found([north(taken, 555)]).length, 0)
  assert.equal(found([taken]).length, 0)
})

test("photos left out and visits in a month that isn't read yet suggest nothing", () => {
  const taken = photo("2026-12-11T08:30")
  assert.deepEqual(
    found([taken], (id) => id === taken.id),
    []
  )
  assert.deepEqual(found([taken], undefined, "2026-11"), [])
})

test("a month shows only its own photos, by date and newest first", () => {
  const photos = ["2026-11-30T23:59", "2026-12-01T00:00", "2026-12-24T18:00", "2026-12-24T19:00", "2027-01-01T00:00"]
  assert.deepEqual(
    photosOfMonth(
      photos.map((at) => photo(at)),
      "2026-12"
    ).map(({ date, photos }) => [date, photos.length, photos[0].id]),
    [
      ["2026-12-24", 2, "2026-12-24T19:00"],
      ["2026-12-01", 1, "2026-12-01T00:00"]
    ]
  )
})
