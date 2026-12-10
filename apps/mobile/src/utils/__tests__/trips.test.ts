import {
  segmentTrips,
  getTripColor,
  TRIP_COLORS,
  computeTripStats,
  buildSpeedProfile,
  buildElevationProfile,
  buildBoundaryOverrideMap,
  gapsBetweenTrips,
  boundarySplits,
  splitBlockedReason,
  SPLIT_BLOCKED_ALREADY_BOUNDARY,
  SPLIT_BLOCKED_TOO_SHORT,
  SPLIT_BLOCKED_TRIP_TOO_SHORT,
  displaySpeeds
} from "../trips"
import { t } from "../../i18n/t"
import { formatDuration, formatTime, formatDate } from "../geo"
import { computeTotalDistance } from "@colota/shared"
import { BOUNDARY_ACTION_MERGE, BOUNDARY_ACTION_SPLIT, type TripBoundaryOverride } from "../../types/global"

const METRE_IN_DEGREES = 180 / (Math.PI * 6_371_000)

describe("segmentTrips", () => {
  it("returns empty array for empty input", () => {
    expect(segmentTrips([])).toEqual([])
  })

  it("filters out single-point trips", () => {
    const locations = [{ latitude: 52.52, longitude: 13.405, timestamp: 1000 }]
    const trips = segmentTrips(locations)
    expect(trips).toHaveLength(0)
  })

  it("returns one trip when no gaps exceed threshold", () => {
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.521, longitude: 13.405, timestamp: 1005 },
      { latitude: 52.522, longitude: 13.405, timestamp: 1010 }
    ]
    const trips = segmentTrips(locations)
    expect(trips).toHaveLength(1)
    expect(trips[0].locationCount).toBe(3)
    expect(trips[0].startTime).toBe(1000)
    expect(trips[0].endTime).toBe(1010)
  })

  it("splits into two trips on a 15-minute gap", () => {
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.521, longitude: 13.405, timestamp: 1005 },
      { latitude: 52.53, longitude: 13.405, timestamp: 1905 }, // 900s gap
      { latitude: 52.531, longitude: 13.405, timestamp: 1910 }
    ]
    const trips = segmentTrips(locations)
    expect(trips).toHaveLength(2)
    expect(trips[0].index).toBe(1)
    expect(trips[0].locationCount).toBe(2)
    expect(trips[0].endTime).toBe(1005)
    expect(trips[1].index).toBe(2)
    expect(trips[1].locationCount).toBe(2)
    expect(trips[1].startTime).toBe(1905)
  })

  it("splits into multiple trips with multiple gaps", () => {
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.521, longitude: 13.405, timestamp: 1005 },
      { latitude: 52.53, longitude: 13.405, timestamp: 2000 }, // 995s gap
      { latitude: 52.531, longitude: 13.405, timestamp: 2005 },
      { latitude: 52.54, longitude: 13.405, timestamp: 3000 }, // 995s gap
      { latitude: 52.541, longitude: 13.405, timestamp: 3005 }
    ]
    const trips = segmentTrips(locations)
    expect(trips).toHaveLength(3)
    expect(trips[0].index).toBe(1)
    expect(trips[1].index).toBe(2)
    expect(trips[2].index).toBe(3)
  })

  it("does not split when gap is just below threshold", () => {
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.521, longitude: 13.405, timestamp: 1899 } // 899s < 900s
    ]
    const trips = segmentTrips(locations)
    expect(trips).toHaveLength(1)
  })

  it("splits when gap is exactly at threshold", () => {
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.521, longitude: 13.405, timestamp: 1005 },
      { latitude: 52.53, longitude: 13.405, timestamp: 1905 }, // exactly 900s gap
      { latitude: 52.531, longitude: 13.405, timestamp: 1910 }
    ]
    const trips = segmentTrips(locations)
    expect(trips).toHaveLength(2)
  })

  it("computes distance for each trip", () => {
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.53, longitude: 13.405, timestamp: 1005 } // ~1.11 km
    ]
    const trips = segmentTrips(locations)
    expect(trips[0].distance).toBeGreaterThan(1000)
    expect(trips[0].distance).toBeLessThan(1200)
  })

  it("drops a stationary run at a single coordinate", () => {
    // Heartbeat points at the zone centre
    const locations = Array.from({ length: 20 }, (_, i) => ({
      latitude: 52.52,
      longitude: 13.405,
      timestamp: 1000 + i * 600
    }))
    expect(segmentTrips(locations)).toHaveLength(0)
  })

  it("drops a jittering stationary run even though its total distance is long", () => {
    // Real fixes, so every point moves - total distance passes 200m while the bbox stays ~60m
    const offsets = [0, 0.0002, -0.0001, 0.00025, -0.00022, 0.0001, -0.00025, 0.00018, -0.00015, 0.00022]
    const locations = offsets.map((d, i) => ({
      latitude: 52.52 + d,
      longitude: 13.405 + (i % 2 === 0 ? d : -d),
      timestamp: 1000 + i * 600
    }))
    expect(computeTotalDistance(locations)).toBeGreaterThan(200)
    expect(segmentTrips(locations)).toHaveLength(0)
  })

  it("keeps a round trip that returns to its start", () => {
    // start == end, but the track reaches ~330m away
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.521, longitude: 13.405, timestamp: 1100 },
      { latitude: 52.523, longitude: 13.405, timestamp: 1200 },
      { latitude: 52.521, longitude: 13.405, timestamp: 1300 },
      { latitude: 52.52, longitude: 13.405, timestamp: 1400 }
    ]
    expect(segmentTrips(locations)).toHaveLength(1)
  })

  it("reports each trip's offset into the full location array", () => {
    // TrackMap indexes point colors by this offset
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.522, longitude: 13.405, timestamp: 1005 },
      // stationary run, dropped
      { latitude: 52.6, longitude: 13.405, timestamp: 2000 },
      { latitude: 52.6, longitude: 13.405, timestamp: 2600 },
      { latitude: 52.6, longitude: 13.405, timestamp: 3200 },
      { latitude: 52.7, longitude: 13.405, timestamp: 4200 },
      { latitude: 52.702, longitude: 13.405, timestamp: 4205 }
    ]
    const trips = segmentTrips(locations)
    expect(trips).toHaveLength(2)
    expect(trips[0].startIndex).toBe(0)
    expect(trips[1].startIndex).toBe(5)
  })

  it("respects custom gap threshold", () => {
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.521, longitude: 13.405, timestamp: 1005 },
      { latitude: 52.53, longitude: 13.405, timestamp: 1305 }, // 300s gap
      { latitude: 52.531, longitude: 13.405, timestamp: 1310 }
    ]
    expect(segmentTrips(locations, 300)).toHaveLength(2)
    expect(segmentTrips(locations, 301)).toHaveLength(1)
  })
})

describe("manual trip boundary overrides", () => {
  const overrideMap = (overrides: TripBoundaryOverride[]) => buildBoundaryOverrideMap(overrides)

  it("keeps a merged boundary as one trip even though the gap exceeds the threshold", () => {
    // The point of a merge: the user says a long stop was still the same journey
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.521, longitude: 13.405, timestamp: 1005 },
      { latitude: 52.53, longitude: 13.405, timestamp: 1905 }, // 900s gap
      { latitude: 52.531, longitude: 13.405, timestamp: 1910 }
    ]
    expect(segmentTrips(locations)).toHaveLength(2)

    const merged = segmentTrips(
      locations,
      undefined,
      overrideMap([{ before_timestamp: 1005, after_timestamp: 1905, action: BOUNDARY_ACTION_MERGE }])
    )
    expect(merged).toHaveLength(1)
    expect(merged[0].locationCount).toBe(4)
  })

  it("splits a short gap the user marked, which the threshold would never split on its own", () => {
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.521, longitude: 13.405, timestamp: 1005 },
      { latitude: 52.53, longitude: 13.405, timestamp: 1010 },
      { latitude: 52.531, longitude: 13.405, timestamp: 1015 }
    ]
    expect(segmentTrips(locations)).toHaveLength(1)

    const split = segmentTrips(
      locations,
      undefined,
      overrideMap([{ before_timestamp: 1005, after_timestamp: 1010, action: BOUNDARY_ACTION_SPLIT }])
    )
    expect(split).toHaveLength(2)
    expect(split[0].endTime).toBe(1005)
    expect(split[1].startTime).toBe(1010)
  })

  it("keeps both sides of a manual split even when one is too small to survive the extent filter", () => {
    // Otherwise the user taps Split, the fragment is dropped as stationary jitter, and the
    // action looks like it silently did nothing.
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.53, longitude: 13.405, timestamp: 1005 },
      { latitude: 52.5300001, longitude: 13.405, timestamp: 1010 },
      { latitude: 52.5300002, longitude: 13.405, timestamp: 1015 }
    ]
    const split = segmentTrips(
      locations,
      undefined,
      overrideMap([{ before_timestamp: 1005, after_timestamp: 1010, action: BOUNDARY_ACTION_SPLIT }])
    )
    expect(split).toHaveLength(2)
    expect(split[1].locationCount).toBe(2)
    // Re-indexed contiguously, so the UI never shows a gap in trip numbering
    expect(split.map((trip) => trip.index)).toEqual([1, 2])
  })

  it("drops a one-point segment even though a split forces it", () => {
    // A split is only written where both sides have two points, but deleting a point afterwards
    // can leave one side with a single fix. A lone point has no duration and no distance, so the
    // forced exemption stops here rather than displaying it.
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.53, longitude: 13.405, timestamp: 1005 },
      { latitude: 52.5300001, longitude: 13.405, timestamp: 1010 }
    ]
    const trips = segmentTrips(
      locations,
      undefined,
      overrideMap([{ before_timestamp: 1000, after_timestamp: 1005, action: BOUNDARY_ACTION_SPLIT }])
    )
    // The two-point side survives on the exemption; the one-point side does not
    expect(trips).toHaveLength(1)
    expect(trips[0].locationCount).toBe(2)
    expect(trips[0].startTime).toBe(1005)
  })

  it("ignores an override whose timestamps no longer exist", () => {
    // Points can be deleted after an edit; the override has to degrade to a no-op, not misfire
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.521, longitude: 13.405, timestamp: 1005 },
      { latitude: 52.53, longitude: 13.405, timestamp: 1905 },
      { latitude: 52.531, longitude: 13.405, timestamp: 1910 }
    ]
    const trips = segmentTrips(
      locations,
      undefined,
      overrideMap([{ before_timestamp: 7777, after_timestamp: 8888, action: BOUNDARY_ACTION_MERGE }])
    )
    expect(trips).toHaveLength(2)
  })
})

describe("gapsBetweenTrips", () => {
  it("returns the single gap between two directly adjacent trips", () => {
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.521, longitude: 13.405, timestamp: 1005 },
      { latitude: 52.53, longitude: 13.405, timestamp: 1905 },
      { latitude: 52.531, longitude: 13.405, timestamp: 1910 }
    ]
    const trips = segmentTrips(locations)
    expect(gapsBetweenTrips(locations, trips[0], trips[1])).toEqual([
      { before_timestamp: 1005, after_timestamp: 1905, action: BOUNDARY_ACTION_MERGE }
    ])
  })

  it("covers every splitting boundary when a filtered-out trip sits between the two trips", () => {
    // Trips dropped by the extent filter keep their points in the array, so merging across one
    // spans more than one boundary. Writing only the endpoint pair would match no real gap.
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.522, longitude: 13.405, timestamp: 1005 },
      // stationary run, dropped by the extent filter
      { latitude: 52.6, longitude: 13.405, timestamp: 2000 },
      { latitude: 52.6, longitude: 13.405, timestamp: 2600 },
      { latitude: 52.6, longitude: 13.405, timestamp: 3200 },
      { latitude: 52.7, longitude: 13.405, timestamp: 4200 },
      { latitude: 52.702, longitude: 13.405, timestamp: 4205 }
    ]
    const trips = segmentTrips(locations)
    expect(trips).toHaveLength(2)

    const gaps = gapsBetweenTrips(locations, trips[0], trips[1])
    // Only the two boundaries that actually split. The 600s steps inside the stationary run are
    // under the threshold and would never split, so a row for either would be a permanent no-op.
    expect(gaps.map((g) => [g.before_timestamp, g.after_timestamp])).toEqual([
      [1005, 2000],
      [3200, 4200]
    ])

    // Suppressing exactly those two is still enough to collapse everything into one trip
    expect(segmentTrips(locations, undefined, buildBoundaryOverrideMap(gaps))).toHaveLength(1)
  })

  it("returns a boundary the user had split, so merging the two trips undoes the split", () => {
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { latitude: 52.53, longitude: 13.405, timestamp: 1005 },
      { latitude: 52.54, longitude: 13.405, timestamp: 1010 },
      { latitude: 52.55, longitude: 13.405, timestamp: 1015 }
    ]
    const trips = segmentTrips(locations)
    expect(trips).toHaveLength(1)

    // A short boundary only counts because a SPLIT override is holding it open
    const overrides = buildBoundaryOverrideMap([
      { before_timestamp: 1005, after_timestamp: 1010, action: BOUNDARY_ACTION_SPLIT }
    ])
    const split = segmentTrips(locations, undefined, overrides)
    expect(gapsBetweenTrips(locations, split[0], split[1], overrides)).toEqual([
      { before_timestamp: 1005, after_timestamp: 1010, action: BOUNDARY_ACTION_MERGE }
    ])
  })
})

describe("splitBlockedReason", () => {
  // 6 points, 5s apart, all one trip
  const day = Array.from({ length: 6 }, (_, i) => ({
    id: i + 1,
    latitude: 52.52 + i * 0.01,
    longitude: 13.405,
    timestamp: 1000 + i * 5
  }))

  it("blocks a split that would leave a one-point trip on either side", () => {
    // A one-point trip has no duration and no distance, and the forced-split exemption means it
    // would be displayed rather than dropped by the extent filter
    expect(splitBlockedReason(day, 1)).toBe(SPLIT_BLOCKED_TOO_SHORT) // leaves [p0] behind
    expect(splitBlockedReason(day, day.length - 1)).toBe(SPLIT_BLOCKED_TOO_SHORT) // leaves [p5] ahead
    expect(splitBlockedReason(day, 2)).toBeNull()
    expect(splitBlockedReason(day, 3)).toBeNull()
  })

  it("blocks the ends of the array outright", () => {
    expect(splitBlockedReason(day, 0)).toBe(SPLIT_BLOCKED_ALREADY_BOUNDARY)
    expect(splitBlockedReason(day, -1)).toBe(SPLIT_BLOCKED_ALREADY_BOUNDARY)
    expect(splitBlockedReason(day, day.length)).toBe(SPLIT_BLOCKED_ALREADY_BOUNDARY)
  })

  it("gives a trip too short to split the same answer wherever it is tapped", () => {
    // Otherwise the first point says "already starts a trip" and the second says "needs two
    // points a side", sending the user round a loop of points that all refuse
    const twoPoint = day.slice(0, 2)
    expect(splitBlockedReason(twoPoint, 0)).toBe(SPLIT_BLOCKED_TRIP_TOO_SHORT)
    expect(splitBlockedReason(twoPoint, 1)).toBe(SPLIT_BLOCKED_TRIP_TOO_SHORT)

    const threePoint = day.slice(0, 3)
    expect(threePoint.map((_, i) => splitBlockedReason(threePoint, i))).toEqual([
      SPLIT_BLOCKED_TRIP_TOO_SHORT,
      SPLIT_BLOCKED_TRIP_TOO_SHORT,
      SPLIT_BLOCKED_TRIP_TOO_SHORT
    ])

    // Four points split down the middle into two two-point trips
    expect(splitBlockedReason(day.slice(0, 4), 2)).toBeNull()
  })

  it("reports the short-trip reason from the containing run, not the whole day", () => {
    // A two-point trip next to a long one is still too short, even though the day has plenty
    const dayWithShortTrip = [
      { id: 1, latitude: 52.52, longitude: 13.405, timestamp: 1000 },
      { id: 2, latitude: 52.53, longitude: 13.405, timestamp: 1005 },
      { id: 3, latitude: 52.54, longitude: 13.405, timestamp: 1010 },
      { id: 4, latitude: 52.55, longitude: 13.405, timestamp: 1015 },
      // 900s gap, then a two-point trip
      { id: 5, latitude: 52.56, longitude: 13.405, timestamp: 1915 },
      { id: 6, latitude: 52.57, longitude: 13.405, timestamp: 1920 }
    ]
    expect(splitBlockedReason(dayWithShortTrip, 4)).toBe(SPLIT_BLOCKED_TRIP_TOO_SHORT)
    expect(splitBlockedReason(dayWithShortTrip, 5)).toBe(SPLIT_BLOCKED_TRIP_TOO_SHORT)
    // The four-point trip beside it is unaffected
    expect(splitBlockedReason(dayWithShortTrip, 2)).toBeNull()
  })

  // Two four-point trips either side of a 900s gap, so every run is long enough to split and
  // the per-point reasons are what's actually under test
  const twoTrips = [
    { id: 1, latitude: 52.52, longitude: 13.405, timestamp: 1000 },
    { id: 2, latitude: 52.53, longitude: 13.405, timestamp: 1005 },
    { id: 3, latitude: 52.54, longitude: 13.405, timestamp: 1010 },
    { id: 4, latitude: 52.55, longitude: 13.405, timestamp: 1015 },
    // 900s gap: index 4 already starts a trip
    { id: 5, latitude: 52.56, longitude: 13.405, timestamp: 1915 },
    { id: 6, latitude: 52.57, longitude: 13.405, timestamp: 1920 },
    { id: 7, latitude: 52.58, longitude: 13.405, timestamp: 1925 },
    { id: 8, latitude: 52.59, longitude: 13.405, timestamp: 1930 }
  ]

  it("names the right reason for a boundary that already splits", () => {
    expect(splitBlockedReason(twoTrips, 4)).toBe(SPLIT_BLOCKED_ALREADY_BOUNDARY)
    expect(splitBlockedReason(twoTrips, 3)).toBe(SPLIT_BLOCKED_TOO_SHORT) // leaves [p3] alone
    expect(splitBlockedReason(twoTrips, 5)).toBe(SPLIT_BLOCKED_TOO_SHORT) // leaves [p4] alone
    expect(splitBlockedReason(twoTrips, 2)).toBeNull()
    expect(splitBlockedReason(twoTrips, 6)).toBeNull()
  })

  it("keeps a merged boundary splittable, so a merge can be undone", () => {
    const merged = buildBoundaryOverrideMap([
      { before_timestamp: 1015, after_timestamp: 1915, action: BOUNDARY_ACTION_MERGE }
    ])
    // Without the override the gap is a real boundary and index 4 is not splittable
    expect(splitBlockedReason(twoTrips, 4)).toBe(SPLIT_BLOCKED_ALREADY_BOUNDARY)
    expect(splitBlockedReason(twoTrips, 4, merged)).toBeNull()
  })
})

describe("boundarySplits", () => {
  it("splits on a gap at or over the threshold, and not under it", () => {
    expect(boundarySplits(1000, 1900)).toBe(true)
    expect(boundarySplits(1000, 1899)).toBe(false)
  })

  it("lets an override win over the gap in both directions", () => {
    // This is what stops the merge and split call sites disagreeing with segmentTrips
    const merged = buildBoundaryOverrideMap([
      { before_timestamp: 1000, after_timestamp: 1900, action: BOUNDARY_ACTION_MERGE }
    ])
    expect(boundarySplits(1000, 1900, merged)).toBe(false)

    const forced = buildBoundaryOverrideMap([
      { before_timestamp: 1000, after_timestamp: 1005, action: BOUNDARY_ACTION_SPLIT }
    ])
    expect(boundarySplits(1000, 1005, forced)).toBe(true)
  })
})

describe("formatDuration", () => {
  it("formats minutes only", () => {
    expect(formatDuration(300)).toBe("5min")
    expect(formatDuration(0)).toBe("0min")
    expect(formatDuration(59)).toBe("0min")
    expect(formatDuration(60)).toBe("1min")
  })

  it("formats hours and minutes", () => {
    expect(formatDuration(3600)).toBe("1h 0min")
    expect(formatDuration(3660)).toBe("1h 1min")
    expect(formatDuration(7200)).toBe("2h 0min")
    expect(formatDuration(5400)).toBe("1h 30min")
  })

  it("clamps negative values to 0", () => {
    expect(formatDuration(-1)).toBe("0min")
    expect(formatDuration(-3600)).toBe("0min")
  })
})

describe("getTripColor", () => {
  it("returns first color for index 1", () => {
    expect(getTripColor(1)).toBe(TRIP_COLORS[0])
  })

  it("cycles through colors", () => {
    for (let i = 0; i < TRIP_COLORS.length; i++) {
      expect(getTripColor(i + 1)).toBe(TRIP_COLORS[i])
    }
  })

  it("wraps around when index exceeds palette length", () => {
    expect(getTripColor(TRIP_COLORS.length + 1)).toBe(TRIP_COLORS[0])
    expect(getTripColor(TRIP_COLORS.length + 2)).toBe(TRIP_COLORS[1])
  })
})

describe("computeTripStats", () => {
  it("returns zeros for empty locations", () => {
    const stats = computeTripStats([])
    expect(stats.avgSpeed).toBe(0)
    expect(stats.elevationGain).toBe(0)
    expect(stats.elevationLoss).toBe(0)
  })

  it("does not let a densely recorded slow stretch outweigh a sparse fast one", () => {
    // 50 fixes a second apart cover ~270m, then 3 fixes ten minutes apart cover ~400km
    const slow = Array.from({ length: 50 }, (_, i) => ({
      latitude: i * 0.00005,
      longitude: 0,
      timestamp: 1000 + i,
      speed: 5
    }))
    const fast = Array.from({ length: 3 }, (_, i) => ({
      latitude: 0.00245 + (i + 1) * 1.2,
      longitude: 0,
      timestamp: 1049 + (i + 1) * 600,
      speed: 250
    }))
    // ~400.6km in 1849s
    expect(computeTripStats([...slow, ...fast]).avgSpeed).toBeCloseTo(216.6, 0)
  })

  it("divides distance by elapsed time, whatever speeds the fixes report", () => {
    const locations = [
      { latitude: 52.52, longitude: 13.405, timestamp: 1000, speed: 3 },
      { latitude: 52.53, longitude: 13.405, timestamp: 1050, speed: 3 }
    ]
    // ~1112m in 50s
    expect(computeTripStats(locations).avgSpeed).toBeCloseTo(22.24, 2)
  })

  it("reports no average speed when the trip spans no time", () => {
    const locations = [
      { latitude: 52.52, longitude: 13.405, speed: 3 },
      { latitude: 52.53, longitude: 13.405, speed: 3 }
    ]
    expect(computeTripStats(locations).avgSpeed).toBe(0)
  })

  it("rejects alternating altitude noise instead of counting it as climb", () => {
    // Noise alternating with the true value turns a steady 20m climb into a swing many times its
    // size, which the raw sum counted as ascent
    const locations = Array.from({ length: 41 }, (_, i) => ({
      latitude: 0,
      longitude: 0,
      altitude: i % 2 === 0 ? 500 + i / 2 : 480,
      timestamp: 1000 + i * 6
    }))
    const stats = computeTripStats(locations)
    expect(stats.elevationGain).toBeLessThan(30)
    expect(stats.elevationLoss).toBeLessThan(15)
  })

  it("keeps sustained climb after smoothing", () => {
    // A real ascent must survive the filter that rejects the noise above. Smoothing shortens the
    // span slightly at both ends, so allow a small shortfall but never an overcount.
    const locations = Array.from({ length: 201 }, (_, i) => ({
      latitude: 0,
      longitude: 0,
      altitude: 500 + i * 0.5,
      timestamp: 1000 + i * 6
    }))
    const stats = computeTripStats(locations)
    expect(stats.elevationGain).toBeGreaterThan(95)
    expect(stats.elevationGain).toBeLessThanOrEqual(100)
    expect(stats.elevationLoss).toBe(0)
  })

  it("reports the same climb whatever the fix interval", () => {
    // The window is in seconds, not samples, so doubling the tracking rate must not change the
    // answer. A sample-width window reported wildly different numbers for the same terrain.
    const climbAt = (intervalSeconds: number, points: number) =>
      computeTripStats(
        Array.from({ length: points }, (_, i) => ({
          latitude: 0,
          longitude: 0,
          altitude: 500 + i * (120 / (points - 1)),
          timestamp: 1000 + i * intervalSeconds
        }))
      ).elevationGain

    const slow = climbAt(6, 101) // 600s of climbing, 6s fixes
    const fast = climbAt(3, 201) // same 600s and same 120m, 3s fixes
    expect(Math.abs(fast - slow)).toBeLessThan(3)
  })

  it("ignores elevation diff when altitude is null", () => {
    const locations = [
      { latitude: 0, longitude: 0, altitude: 100 },
      { latitude: 0, longitude: 0, altitude: undefined },
      { latitude: 0, longitude: 0, altitude: 200 }
    ]
    const stats = computeTripStats(locations)
    // null gap means no diff is computed for either adjacent pair
    expect(stats.elevationGain).toBe(0)
    expect(stats.elevationLoss).toBe(0)
  })

  it("does not bridge across a point with no altitude", () => {
    // Two descents separated by a missing altitude. Smoothing must not join them: the 200m step
    // up across the gap is not climb the user did, and would read as such if the runs merged.
    const descent = (base: number, from: number) =>
      Array.from({ length: 15 }, (_, i) => ({
        latitude: 0,
        longitude: 0,
        altitude: base - i * 2,
        timestamp: from + i * 6
      }))
    const stats = computeTripStats([
      ...descent(500, 1000),
      { latitude: 0, longitude: 0, altitude: undefined, timestamp: 1090 },
      ...descent(700, 1100)
    ])
    expect(stats.elevationGain).toBe(0)
    expect(stats.elevationLoss).toBeLessThan(56) // two runs of at most 28m, not the 256m bridged
  })

  it("leaves sparsely sampled tracks unsmoothed", () => {
    // Points minutes apart carry no per-fix noise, so smoothing would remove real terrain
    const altitudes = [500, 520, 540, 560, 540, 530, 540, 550, 560]
    const locations = altitudes.map((altitude, i) => ({
      latitude: 0,
      longitude: 0,
      altitude,
      timestamp: 1000 + i * 300
    }))
    const stats = computeTripStats(locations)
    expect(stats.elevationGain).toBe(90)
    expect(stats.elevationLoss).toBe(30)
  })

  it("handles flat terrain (no gain or loss)", () => {
    const locations = [
      { latitude: 0, longitude: 0, altitude: 500 },
      { latitude: 0, longitude: 0, altitude: 500 },
      { latitude: 0, longitude: 0, altitude: 500 }
    ]
    const stats = computeTripStats(locations)
    expect(stats.elevationGain).toBe(0)
    expect(stats.elevationLoss).toBe(0)
  })
})

describe("formatTime", () => {
  it("formats without seconds by default", () => {
    // Use a fixed timestamp: 2024-01-15 14:30:00 UTC
    const ts = Math.floor(new Date("2024-01-15T14:30:00Z").getTime() / 1000)
    const result = formatTime(ts)
    // Should not contain a third colon-separated group (seconds)
    // The exact format depends on locale, but it should have hour and minute
    expect(result).toBeTruthy()
    expect(result.length).toBeGreaterThan(0)
  })

  it("includes seconds when showSeconds is true", () => {
    const ts = Math.floor(new Date("2024-01-15T14:30:45Z").getTime() / 1000)
    const withSeconds = formatTime(ts, true)
    const withoutSeconds = formatTime(ts, false)
    // The version with seconds should be longer
    expect(withSeconds.length).toBeGreaterThan(withoutSeconds.length)
  })
})

describe("formatDate", () => {
  it("returns a non-empty string", () => {
    // 2024-01-15 12:00:00 UTC
    const ts = Math.floor(new Date("2024-01-15T12:00:00Z").getTime() / 1000)
    const result = formatDate(ts)
    expect(result).toBeTruthy()
    expect(result.length).toBeGreaterThan(0)
  })

  it("includes weekday and month", () => {
    // Force a known date: 2024-01-15 is a Monday
    const ts = Math.floor(new Date("2024-01-15T12:00:00Z").getTime() / 1000)
    const result = formatDate(ts)
    // Should contain abbreviated weekday and month (locale-dependent but always present)
    expect(result).toMatch(/\w{2,}/)
  })

  it("returns different strings for different dates", () => {
    const ts1 = Math.floor(new Date("2024-01-15T12:00:00Z").getTime() / 1000)
    const ts2 = Math.floor(new Date("2024-06-20T12:00:00Z").getTime() / 1000)
    expect(formatDate(ts1)).not.toBe(formatDate(ts2))
  })
})

describe("split refusal wording", () => {
  it("says why a split was refused in words, since the map cannot show it on the point", () => {
    expect(t(SPLIT_BLOCKED_TRIP_TOO_SHORT)).toBe(
      "This trip is too short to split. Splitting makes two trips, and each one needs at least two points."
    )
    expect(t(SPLIT_BLOCKED_ALREADY_BOUNDARY)).toBe("This point already starts a trip.")
    expect(t(SPLIT_BLOCKED_TOO_SHORT)).toMatch(/^A split needs at least two points on each side/)
  })
})

describe("buildSpeedProfile", () => {
  it("gives a stretch its share of the time, not its share of the points", () => {
    // 91 fixes in the first 90s, 9 over the next 810s
    const dense = Array.from({ length: 91 }, (_, i) => ({ latitude: 0, longitude: 0, timestamp: 1000 + i, speed: 1 }))
    const sparse = Array.from({ length: 9 }, (_, i) => ({
      latitude: 0,
      longitude: 0,
      timestamp: 1090 + (i + 1) * 90,
      speed: 100
    }))

    expect(buildSpeedProfile([...dense, ...sparse], 11)).toEqual([1, 1, 100, 100, 100, 100, 100, 100, 100, 100, 100])
  })

  it("draws a straight line across time no fix was recorded in", () => {
    const locations = [
      { latitude: 0, longitude: 0, timestamp: 1000, speed: 10 },
      { latitude: 0, longitude: 0, timestamp: 1001, speed: 10 },
      { latitude: 0, longitude: 0, timestamp: 1002, speed: 10 },
      { latitude: 0, longitude: 0, timestamp: 4000, speed: 40 }
    ]
    const profile = buildSpeedProfile(locations, 120)

    expect(profile).toHaveLength(4)
    profile.forEach((value, i) => expect(value).toBeCloseTo([10, 20, 30, 40][i], 6))
  })

  it("keeps a stop on the chart for as long as it lasted", () => {
    // Moving for 100s, stopped for 800s with only two fixes, moving again for 100s
    const locations = [
      ...Array.from({ length: 11 }, (_, i) => ({ latitude: 0, longitude: 0, timestamp: 1000 + i * 10, speed: 10 })),
      { latitude: 0, longitude: 0, timestamp: 1200, speed: 0 },
      { latitude: 0, longitude: 0, timestamp: 1800, speed: 0 },
      ...Array.from({ length: 11 }, (_, i) => ({ latitude: 0, longitude: 0, timestamp: 1900 + i * 10, speed: 10 }))
    ]
    const profile = buildSpeedProfile(locations, 11)

    expect(profile.slice(2, 9)).toEqual([0, 0, 0, 0, 0, 0, 0])
  })

  // The first three points lie inside the first 30 s, too close to any earlier one to work a speed out.
  it("places a speed by its own time when the first points have none to show", () => {
    const locations = Array.from({ length: 20 }, (_, i) => ({
      latitude: 0,
      longitude: 0,
      timestamp: 1000 + i * 10,
      speed: i < 3 ? undefined : i
    }))
    expect(buildSpeedProfile(locations, 10)).toEqual([3, 3, 4.5, 6.5, 8.5, 10.5, 12.5, 14.5, 16.5, 18.5])
  })

  it("draws a trip imported without speed from time and distance, rather than leaving it without a chart", () => {
    const locations = Array.from({ length: 10 }, (_, i) => ({
      latitude: i * METRE_IN_DEGREES * 100,
      longitude: 0,
      timestamp: 1000 + i * 10
    }))
    const profile = buildSpeedProfile(locations, 120)

    expect(profile).toHaveLength(7)
    profile.forEach((value) => expect(value).toBeCloseTo(10, 6))
  })

  // Nine seconds is too short to work a speed out of the points without one.
  it("returns nothing when too few points carry a speed to draw a line", () => {
    const locations = Array.from({ length: 10 }, (_, i) => ({
      latitude: 0,
      longitude: 0,
      timestamp: 1000 + i,
      speed: i < 2 ? 5 : undefined
    }))
    expect(buildSpeedProfile(locations, 120)).toEqual([])
  })

  it("spreads the points evenly when the trip spans no time", () => {
    const locations = [1, 2, 3, 4].map((speed) => ({ latitude: 0, longitude: 0, speed }))
    expect(buildSpeedProfile(locations, 120)).toEqual([1, 2, 3, 4])
  })
})

describe("displaySpeeds", () => {
  const walk = (metresPerStep: number, seconds: number[], speed?: number) =>
    seconds.map((s, i) => ({
      latitude: i * metresPerStep * METRE_IN_DEGREES,
      longitude: 0,
      timestamp: 1000 + s,
      speed
    }))

  it("keeps a stored speed, since a measurement beats an estimate", () => {
    const result = displaySpeeds(walk(100, [0, 10, 20, 30, 40], 3))

    expect(result.speeds).toEqual([3, 3, 3, 3, 3])
    expect(result.derived).toBe(false)
  })

  it("works a missing speed out over the latest point at least 30 s earlier", () => {
    const result = displaySpeeds(walk(100, [0, 10, 20, 30, 40]))

    expect(result.speeds.slice(0, 3)).toEqual([null, null, null])
    expect(result.speeds[3]).toBeCloseTo(10, 6)
    expect(result.speeds[4]).toBeCloseTo(10, 6)
    expect(result.derived).toBe(true)
  })

  it("measures over the latest 30 s, so a slowdown shows once it has lasted that long", () => {
    let metres = 0
    const points = Array.from({ length: 120 }, (_, i) => {
      if (i > 0) metres += i <= 60 ? 10 : 2
      return { latitude: metres * METRE_IN_DEGREES, longitude: 0, timestamp: 1000 + i }
    })
    const { speeds } = displaySpeeds(points)

    expect(speeds[60]).toBeCloseTo(10, 6)
    expect(speeds[119]).toBeCloseTo(2, 6)
  })

  // Fixes scattered within 10 m at a standstill read up to 36 km/h one second apart.
  it("keeps GPS wobble at a standstill under 1.2 km/h rather than showing walking pace", () => {
    const wobble = Array.from({ length: 90 }, (_, i) => ({
      latitude: (((i * 7919) % 101) / 50 - 1) * 5 * METRE_IN_DEGREES,
      longitude: 0,
      timestamp: 1000 + i
    }))

    for (const speed of displaySpeeds(wobble).speeds.slice(30)) expect(speed!).toBeLessThanOrEqual(10 / 30)
  })

  // A blank point would let the chart draw a straight line from the speed before the stop to the speed after it.
  it("reads a long stop as standing still", () => {
    const stop = [0, 30, 60, 660].map((seconds, i) => ({
      latitude: Math.min(i, 2) * 100 * METRE_IN_DEGREES,
      longitude: 0,
      timestamp: 1000 + seconds
    }))

    expect(displaySpeeds(stop).speeds[3]).toBe(0)
  })

  it("shows no speed for a jump faster than 400 m/s, which is a bad fix and not travel", () => {
    const result = displaySpeeds(walk(20_000, [0, 30]))

    expect(result.speeds).toEqual([null, null])
    expect(result.derived).toBe(false)
  })
})

describe("buildElevationProfile", () => {
  it("gives a stretch its share of the distance, not its share of the points", () => {
    // 91 fixes over the first tenth of the route, 9 over the rest
    const dense = Array.from({ length: 91 }, (_, i) => ({ latitude: i * 0.0001, longitude: 0, altitude: 0 }))
    const sparse = Array.from({ length: 9 }, (_, i) => ({
      latitude: 0.009 + (i + 1) * 0.009,
      longitude: 0,
      altitude: 1000
    }))

    expect(buildElevationProfile([...dense, ...sparse], 11)).toEqual([
      0, 0, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000
    ])
  })

  it("measures distance over every point, including those with no altitude", () => {
    const locations = Array.from({ length: 20 }, (_, i) => ({
      latitude: i * 0.001,
      longitude: 0,
      altitude: i < 10 ? undefined : 100 + i
    }))
    expect(buildElevationProfile(locations, 10)).toEqual([
      110.5, 110.5, 110.5, 110.5, 110.5, 110.5, 112.5, 114.5, 116.5, 118.5
    ])
  })

  it("spreads the points evenly when the trip covers no distance", () => {
    const locations = [1, 2, 3, 4].map((altitude) => ({ latitude: 52.52, longitude: 13.405, altitude }))
    expect(buildElevationProfile(locations, 120)).toEqual([1, 2, 3, 4])
  })
})
