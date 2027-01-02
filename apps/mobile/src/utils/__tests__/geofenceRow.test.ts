import { zoneRowSub } from "../geofenceRow"
import type { Geofence } from "../../types/global"

jest.mock("../geo", () => ({
  formatShortDistance: (m: number) => `${m}m`
}))

const zone = (overrides: Partial<Geofence> = {}): Geofence => ({
  id: 1,
  name: "Home",
  lat: 48.1,
  lon: 11.5,
  radius: 50,
  enabled: true,
  pauseTracking: true,
  pauseOnWifi: false,
  pauseOnMotionless: false,
  motionlessTimeoutMinutes: 5,
  heartbeatEnabled: false,
  heartbeatIntervalMinutes: 15,
  ...overrides
})

describe("zoneRowSub", () => {
  it("says that a zone isn't recorded and when GPS turns off there", () => {
    expect(zoneRowSub(zone(), false)).toBe("50m · Not recorded · GPS stays on")
    expect(zoneRowSub(zone({ pauseOnWifi: true }), false)).toBe("50m · Not recorded · GPS off on WiFi")
    expect(zoneRowSub(zone({ pauseOnMotionless: true }), false)).toBe("50m · Not recorded · GPS off without movement")
    expect(zoneRowSub(zone({ pauseOnWifi: true, pauseOnMotionless: true }), false)).toBe(
      "50m · Not recorded · GPS off on WiFi or without movement"
    )
  })

  it("leaves out the GPS options while the zone records", () => {
    expect(zoneRowSub(zone({ pauseTracking: false, pauseOnWifi: true, pauseOnMotionless: true }), false)).toBe(
      "50m · Recorded as usual"
    )
  })

  it("starts with Paused here in the paused zone", () => {
    expect(zoneRowSub(zone({ pauseOnWifi: true }), true)).toBe("Paused here · 50m · GPS off on WiFi")
  })

  it("leaves out Recorded as usual while tracking is still paused in the zone", () => {
    expect(zoneRowSub(zone({ pauseTracking: false }), true)).toBe("Paused here · 50m")
  })
})
