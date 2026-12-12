import type { LocationCoords, Trip } from "../../types/global"
import { stayTitle, timelineOf, type Stay } from "../timeline"

const at = (latitude: number, timestamp: number) => ({ latitude, longitude: 11, timestamp }) as LocationCoords
const HOME_LAT = 48
const SHOP_LAT = 48.1 // about 11 km north

// Home, a trip to the shop, the shop, a trip back, home again.
const track = [
  at(HOME_LAT, 0),
  at(HOME_LAT, 600),
  at(48.05, 900),
  at(SHOP_LAT, 1200),
  at(SHOP_LAT, 1800),
  at(48.05, 2100),
  at(HOME_LAT, 2400),
  at(HOME_LAT, 3000)
]
const trip = (index: number, startIndex: number): Trip => {
  const locations = track.slice(startIndex, startIndex + 3)
  return {
    index,
    locations,
    startTime: locations[0].timestamp!,
    endTime: locations[2].timestamp!,
    distance: 11_000,
    locationCount: 3,
    startIndex
  }
}
const trips = [trip(1, 1), trip(2, 4)]
const HOME = { id: "AAAAAAAAAAAAAAAAAAAAAA", name: "Home", latitude: HOME_LAT, longitude: 11, radius: 50, added: 1 }

const staysOf = (places = [] as (typeof HOME)[]) =>
  timelineOf(track, trips, places).flatMap((entry) => (entry.kind === "stay" ? [entry.stay] : []))

describe("timelineOf", () => {
  it("puts the stays around the trips in time order", () => {
    expect(timelineOf(track, trips, []).map((entry) => (entry.kind === "trip" ? entry.trip.index : "stay"))).toEqual([
      "stay",
      1,
      "stay",
      2,
      "stay"
    ])
  })

  it("ends a stay at the very points its trips end and start, which the map matches to hide those trip ends", () => {
    const between = staysOf()[1]

    expect(between.from).toBe(track[3])
    expect(between.to).toBe(track[4])
  })

  it("keys each stay by its first point's time, which a reload of the day keeps", () => {
    expect(staysOf().map((stay) => stay.key)).toEqual([0, 1200, 2400])
  })

  it("gives a stay back at an earlier spot that spot's number, so the day reads Place 1, Place 2, Place 1", () => {
    expect(staysOf().map((stay) => stay.number)).toEqual([1, 2, 1])
  })

  it("names the stays inside a named place's radius and leaves the others unnamed", () => {
    expect(staysOf([HOME]).map((stay) => stay.place?.name ?? null)).toEqual(["Home", null, "Home"])
  })

  it("makes a day without trips one stay", () => {
    expect(timelineOf(track, [], []).map((entry) => entry.kind)).toEqual(["stay"])
  })
})

describe("stayTitle", () => {
  it("shows the place's name, else the stay's number on the day", () => {
    const [home, shop] = staysOf([HOME])

    expect(stayTitle(home)).toBe("Home")
    expect(stayTitle(shop as Stay)).toBe("Place 2")
  })
})
