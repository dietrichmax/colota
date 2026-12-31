import assert from "node:assert/strict"
import { test } from "node:test"
import type { NamedPlace } from "../../../packages/shared/src/places.ts"
import type { Photo } from "../web/src/api/immich.ts"
import type { Point } from "../web/src/history/points.ts"
import { timelineOf } from "../web/src/history/timeline.ts"
import { PHOTO_CHOICES, withAdded, withHidden, withPlacePhotos } from "../web/src/photos/photoChoices.ts"
import { photosByEntry } from "../web/src/photos/photosByEntry.ts"

const HOME = [48.13, 11.59]
// 0.02 degrees of latitude are 2.2 km.
const OFFICE = [48.15, 11.59]
/** 08:00 in Munich on 11 December 2026. */
const START = Date.UTC(2026, 11, 11, 7) / 1000

const point = (minute: number, [lat, lon]: number[], zoneName = "Europe/Berlin") =>
  ({ at: START + minute * 60, lat: Math.round(lat * 1e7), lon: Math.round(lon * 1e7), zoneName }) as Point

/** At home from 08:00, on the way from 09:00 to 09:20 with a point only every 10 minutes, then at the office until 11:00. */
const points = [
  ...[0, 20, 40, 60].map((minute) => point(minute, HOME)),
  point(70, [48.14, 11.59]),
  ...[80, 100, 120, 140, 160, 180].map((minute) => point(minute, OFFICE))
]

/** A photo at a local time such as `08:30`, as Immich gives it without a zone. */
const photo = (time: string, [latitude, longitude]: number[] = [], camera = true): Photo => ({
  id: time,
  takenAt: Date.parse(`2026-12-11T${time}:00Z`) / 1000,
  ...(latitude !== undefined && { latitude, longitude }),
  camera
})

/** The times of the photos each entry of the day got. */
function matched(photos: Photo[], named: NamedPlace[] = [], choices = PHOTO_CHOICES.empty) {
  const { entries } = timelineOf(points, named)
  const found = photosByEntry(entries, named, photos, choices)
  assert.deepEqual(
    entries.map((entry) => entry.kind),
    ["stay", "trip", "stay"]
  )
  return entries.map((entry) => (found.get(entry) ?? []).map(({ id }) => id))
}

const home = (radius: number): NamedPlace => ({
  id: "AAAAAAAAAAAAAAAAAAAAAA",
  name: "Home",
  latitude: HOME[0],
  longitude: HOME[1],
  radius,
  added: START
})

/** Some metres north of a place; a degree of latitude is 111.2 km. */
const north = ([lat, lon]: number[], meters: number) => [lat + meters / 111_195, lon]

test("photos go to the stay or trip they were taken on, by the local clock", () => {
  const onTheWay = [48.143, 11.59]
  assert.deepEqual(
    matched([photo("07:59", HOME), photo("08:30", HOME), photo("09:10", onTheWay), photo("10:30", OFFICE)]),
    [["08:30"], ["09:10"], ["10:30"]]
  )
})

test("a photo taken somewhere else at that time isn't shown", () => {
  assert.deepEqual(matched([photo("08:30", OFFICE), photo("09:10", [48.14, 11.6]), photo("10:30", HOME)]), [[], [], []])
})

test("the named place's circle and 100 m around it count", () => {
  const at = (meters: number) => matched([photo("08:30", north(HOME, meters))], [home(300)])[0].length
  assert.equal(at(390), 1)
  assert.equal(at(410), 0)
})

test("a place without a name takes photos up to 200 m away", () => {
  const at = (meters: number) => matched([photo("08:30", north(HOME, meters))])[0].length
  assert.equal(at(190), 1)
  assert.equal(at(210), 0)
})

test("a photo without a location goes by its time, but only with a camera named", () => {
  assert.deepEqual(matched([photo("08:30"), photo("08:31", [], false), photo("09:10"), photo("12:00")]), [
    ["08:30"],
    ["09:10"],
    []
  ])
})

test("a trip into another time zone takes photos by both clocks, and the stay after it keeps its own", () => {
  // From 09:20 in Munich on the phone is in Portugal, where it is an hour earlier.
  const abroad = points.map((point) => (point.at >= START + 80 * 60 ? { ...point, zoneName: "Europe/Lisbon" } : point))
  const { entries } = timelineOf(abroad)
  const found = photosByEntry(
    entries,
    [],
    [photo("08:30", HOME), photo("09:10", north(HOME, 1000)), photo("09:11", OFFICE)],
    PHOTO_CHOICES.empty
  )
  assert.deepEqual(
    entries.map((entry) => found.get(entry)?.map(({ id }) => id)),
    [["08:30"], ["09:10"], ["09:11"]]
  )
})

test("a stay in the hour the clocks go back keeps its photos", () => {
  // 02:30 before the change to 02:20 after it, on 25 October 2026 in Munich.
  const start = Date.UTC(2026, 9, 25, 0, 30) / 1000
  const night = Array.from({ length: 6 }, (_, i) => ({ ...point(0, HOME), at: start + i * 600 }))
  const { entries } = timelineOf(night, [])
  const taken = [40, 10].map((minute) => ({ ...photo("08:30"), takenAt: Date.UTC(2026, 9, 25, 2, minute) / 1000 }))
  assert.deepEqual([...photosByEntry(entries, [], taken, PHOTO_CHOICES.empty).values()], [taken])
})

test("a photo the user hid shows nowhere", () => {
  const hidden = "8a3f5c1e-2b47-4d90-a6c8-1f7e9b0d2c34"
  const photos = [{ ...photo("08:20", HOME), id: hidden }, photo("08:30", HOME)]
  assert.deepEqual(matched(photos, [], withHidden(PHOTO_CHOICES.empty, hidden)), [["08:30"], [], []])
})

test("a place without photos shows none at its stays, and the trips and other places keep theirs", () => {
  const choices = withPlacePhotos(PHOTO_CHOICES.empty, home(50).id, false)
  // Taken as the trip starts, which is still at home.
  const leaving = photo("09:00", HOME)
  const photos = [photo("08:30", HOME), leaving, photo("09:10", north(HOME, 1000)), photo("10:30", OFFICE)]
  assert.deepEqual(matched(photos, [home(50)], choices), [[], ["09:10"], ["10:30"]])
})

const ADDED = "0b9d1c2e-7f36-4a58-8e21-5c4d3b2a1f60"
const addedAtHome = withAdded(PHOTO_CHOICES.empty, home(300).id, [{ photo: ADDED, month: "2026-12" }])
const addedPhoto = (time: string, at?: number[]) => ({ ...photo(time, at, false), id: ADDED })

test("a photo added to a place shows at the visit up to an hour away and no longer on the trip", () => {
  const onTheWay = [48.143, 11.59]
  const taken = [addedPhoto("09:10", onTheWay), photo("09:11", onTheWay)]
  assert.deepEqual(matched(taken, [home(300)]), [[], [ADDED, "09:11"], []])
  assert.deepEqual(matched(taken, [home(300)], addedAtHome), [[ADDED], ["09:11"], []])
  // The visit ended at 09:00.
  assert.deepEqual(matched([addedPhoto("10:00")], [home(300)], addedAtHome), [[ADDED], [], []])
  assert.deepEqual(matched([addedPhoto("10:01")], [home(300)], addedAtHome), [[], [], []])
})

test("an added photo leaves the trip alone while its place shows no photos, and names the place it was added to", () => {
  const taken = [addedPhoto("09:10", [48.143, 11.59])]
  const off = withPlacePhotos(addedAtHome, home(300).id, false)
  assert.deepEqual(matched(taken, [home(300)], off), [[], [ADDED], []])

  const { entries } = timelineOf(points, [home(300)])
  assert.equal(photosByEntry(entries, [home(300)], taken, addedAtHome).get(entries[0])![0].addedTo?.name, "Home")
})

test("a photo added to two places shows at the nearer visit", () => {
  const office: NamedPlace = { ...home(300), id: "AAAAAAAAAAAAAAAAAAAAAQ", name: "Office", latitude: OFFICE[0] }
  const both = (first: NamedPlace, second: NamedPlace) =>
    [first, second].reduce(
      (list, { id }) => withAdded(list, id, [{ photo: ADDED, month: "2026-12" }]),
      PHOTO_CHOICES.empty
    )
  for (const choices of [both(home(300), office), both(office, home(300))]) {
    // Home ended at 09:00, the office began at 09:20.
    assert.deepEqual(matched([addedPhoto("09:05")], [home(300), office], choices), [[ADDED], [], []])
    assert.deepEqual(matched([addedPhoto("09:15")], [home(300), office], choices), [[], [], [ADDED]])
  }
})

test("a photo added to a visit that ended before midnight still finds it", () => {
  const evening = points.map((point) => ({ ...point, at: point.at + 14.5 * 3600 }))
  const { entries } = timelineOf(evening.slice(0, 4), [home(300)])
  // 08:00 to 09:00 becomes 22:30 to 23:30.
  const late = { ...addedPhoto("00:10"), takenAt: Date.parse("2026-12-12T00:10:00Z") / 1000 }
  assert.deepEqual(
    [...photosByEntry(entries, [home(300)], [late], addedAtHome).values()].flat().map(({ id }) => id),
    [ADDED]
  )
})
