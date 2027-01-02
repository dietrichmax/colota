import type { Geofence } from "../../types/global"
import { placeFromZone } from "../zonePlace"

// 0.001 degrees of latitude are 111 m.
const stay = { latitude: 48.1, longitude: 11.5 }
const zone = (name: string, lat: number, radius: number) => ({ name, lat, lon: 11.5, radius }) as Geofence

describe("placeFromZone", () => {
  it("takes the name, center and radius of the geofence around the stay", () => {
    expect(placeFromZone(stay, [zone("Home", 48.101, 150)])).toEqual({
      name: "Home",
      latitude: 48.101,
      longitude: 11.5,
      radius: 150,
      minRadius: expect.closeTo(111, 0)
    })
  })

  it("takes the geofence with the nearest center when several are around the stay", () => {
    const zones = [zone("Campus", 48.101, 200), zone("Office", 48.1005, 100), zone("Town", 48.1015, 200)]
    expect(placeFromZone(stay, zones)?.name).toBe("Office")
  })

  it("is null when the stay is outside every geofence", () => {
    expect(placeFromZone(stay, [zone("Home", 48.102, 150)])).toBeNull()
    expect(placeFromZone(stay, [])).toBeNull()
  })

  it.each([
    [9, false],
    [10, true],
    [200, true],
    [201, false]
  ])("a geofence of %i m counts: %s", (radius, counts) => {
    expect(placeFromZone(stay, [zone("Home", 48.1, radius)]) !== null).toBe(counts)
  })

  it("passes over a nearer geofence that is too large", () => {
    expect(placeFromZone(stay, [zone("Town", 48.1, 5000), zone("Home", 48.1005, 100)])?.name).toBe("Home")
  })

  it("rounds a radius entered in feet up to whole meters, so the place still reaches the stay", () => {
    expect(placeFromZone(stay, [zone("Home", 48.1, 30.48)])?.radius).toBe(31)
  })
})
