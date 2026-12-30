import assert from "node:assert/strict"
import { test } from "node:test"
import type { NamedPlace } from "../../../packages/shared/src/places.ts"
import type { Photo } from "../web/src/api/immich.ts"
import { PHOTO_CHOICES } from "../web/src/photos/photoChoices.ts"
import { nextMonth, photosByVisit } from "../web/src/photos/photosByVisit.ts"
import type { Visit } from "../web/src/places/visits.ts"

const cafe: NamedPlace = {
  id: "AAAAAAAAAAAAAAAAAAAAAg",
  name: "Café",
  latitude: 48.13,
  longitude: 11.59,
  radius: 50,
  added: 1_796_000_000
}

/** At the café from 08:00 to 09:00 UTC. */
const visit = (date: string): Visit => ({
  kind: "stay",
  start: Date.parse(`${date}T08:00:00Z`) / 1000,
  end: Date.parse(`${date}T09:00:00Z`) / 1000,
  startZone: "UTC",
  endZone: "UTC",
  latitude: cafe.latitude,
  longitude: cafe.longitude,
  name: cafe.name,
  place: null,
  date,
  before: null
})

const photo = (at: string): Photo => ({ id: at, takenAt: Date.parse(`${at}:00Z`) / 1000, camera: true })

const visits = ["2026-12-01", "2026-11-30", "2026-11-02"].map(visit)
const ids = (months: [string, Photo[]][]) =>
  photosByVisit(visits, [cafe], new Map(months), PHOTO_CHOICES.empty).map(({ visit, photos }) => [
    visit.date,
    photos.map(({ id }) => id)
  ])

test("the photos of each visit come newest first, and a visit without photos is left out", () => {
  const months: [string, Photo[]][] = [
    ["2026-12", [photo("2026-12-01T08:10"), photo("2026-12-01T08:20"), photo("2026-12-01T12:00")]],
    ["2026-11", [photo("2026-11-02T08:30")]]
  ]
  assert.deepEqual(ids(months), [
    ["2026-12-01", ["2026-12-01T08:20", "2026-12-01T08:10"]],
    ["2026-11-02", ["2026-11-02T08:30"]]
  ])
})

test("a photo that Immich gives with two months, for the days next to each, shows once", () => {
  const both = [photo("2026-11-30T08:10"), photo("2026-12-01T08:10")]
  const months: [string, Photo[]][] = [
    ["2026-12", both],
    ["2026-11", both]
  ]
  assert.deepEqual(ids(months), [
    ["2026-12-01", ["2026-12-01T08:10"]],
    ["2026-11-30", ["2026-11-30T08:10"]]
  ])
})

test("a visit in a month that isn't read yet waits for it, since its neighbour holds only part of the day", () => {
  assert.deepEqual(ids([["2026-12", [photo("2026-11-30T08:10"), photo("2026-12-01T08:10")]]]), [
    ["2026-12-01", ["2026-12-01T08:10"]]
  ])
})

test("a photo from the night before the clocks go back counts for one visit, also with the change in the next month", () => {
  const stay = (date: string, start: string, end: string): Visit => ({
    ...visit(date),
    start: Date.parse(start) / 1000,
    end: Date.parse(end) / 1000,
    startZone: "America/New_York",
    endZone: "America/New_York"
  })
  const before = stay("2026-10-31", "2026-10-31T20:00:00-04:00", "2026-10-31T23:59:59-04:00")
  const change = stay("2026-11-01", "2026-11-01T00:00:00-04:00", "2026-11-01T06:00:00-05:00")
  const late = photo("2026-10-31T23:30")
  const months = new Map([
    ["2026-11", [late]],
    ["2026-10", [late]]
  ])
  assert.deepEqual(photosByVisit([change, before], [cafe], months, PHOTO_CHOICES.empty), [
    { visit: before, photos: [late] }
  ])
})

test("the search ends at five photos or twelve months, and Show older photos goes on after them", () => {
  const months = Array.from({ length: 30 }, (_, i) => `month ${i}`)
  const read = (count: number) => new Map(months.slice(0, count).map((month) => [month, []]))
  const first = { months: 12, photos: 5 }
  assert.equal(nextMonth(months, read(0), 0, first), "month 0")
  assert.equal(nextMonth(months, read(3), 4, first), "month 3")
  assert.equal(nextMonth(months, read(3), 5, first), undefined)
  assert.equal(nextMonth(months, read(12), 0, first), undefined)
  assert.equal(nextMonth(months, read(12), 70, { months: 24, photos: Infinity }), "month 12")
  assert.equal(nextMonth(months, read(30), 0, { months: 36, photos: Infinity }), undefined)
})
