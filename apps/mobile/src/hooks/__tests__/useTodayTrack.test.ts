import { renderHook, act } from "@testing-library/react-native"

// Mock logger
jest.mock("../../utils/logger", () => ({
  logger: { error: jest.fn() }
}))

// Mock NativeLocationService
const mockGetLocationsByDateRange = jest.fn().mockResolvedValue([])

jest.mock("../../services/NativeLocationService", () => ({
  getLocationsByDateRange: (...args: any[]) => mockGetLocationsByDateRange(...args)
}))

import { useTodayTrack } from "../useTodayTrack"
import { logger } from "../../utils/logger"

let appStateCallback: ((state: string) => void) | null = null
const mockAppStateRemove = jest.fn()

beforeEach(() => {
  jest.clearAllMocks()
  jest.useFakeTimers()
  appStateCallback = null
  mockGetLocationsByDateRange.mockResolvedValue([])

  const { AppState } = require("react-native")
  ;(AppState.addEventListener as jest.Mock).mockImplementation((_: string, cb: (state: string) => void) => {
    appStateCallback = cb
    return { remove: mockAppStateRemove }
  })
})

afterEach(() => {
  jest.useRealTimers()
})

function makeCoords(ts: number, lat = 48.1, lon = 11.5) {
  return { latitude: lat, longitude: lon, timestamp: ts, accuracy: 10, speed: 2, altitude: 500 }
}

describe("useTodayTrack", () => {
  describe("initial state", () => {
    it("loads today's track from the DB while idle, so the map can draw it before Start", async () => {
      const dbRows = [{ latitude: 48.1, longitude: 11.5, timestamp: 1000, accuracy: 10, speed: 2, altitude: 500 }]
      mockGetLocationsByDateRange.mockResolvedValueOnce(dbRows)

      const { result } = renderHook(() => useTodayTrack(false, null))
      expect(result.current.locations).toEqual([])

      await act(async () => {})

      expect(mockGetLocationsByDateRange).toHaveBeenCalledTimes(1)
      expect(result.current.locations).toHaveLength(1)
    })

    it("loads locations from DB when tracking starts", async () => {
      const dbRows = [
        { latitude: 48.1, longitude: 11.5, timestamp: 1000, accuracy: 10, speed: 2, altitude: 500 },
        { latitude: 48.2, longitude: 11.6, timestamp: 1010, accuracy: 10, speed: 3, altitude: 510 }
      ]
      mockGetLocationsByDateRange.mockResolvedValueOnce(dbRows)

      const { result } = renderHook(() => useTodayTrack(true, null))

      await act(async () => {})

      expect(mockGetLocationsByDateRange).toHaveBeenCalled()
      expect(result.current.locations).toHaveLength(2)
      expect(result.current.locations[0].latitude).toBe(48.1)
      expect(result.current.locations[1].latitude).toBe(48.2)
    })
  })

  describe("tracking stop", () => {
    it("keeps today's points when tracking stops, because the day's track is still today's track", async () => {
      const dbRows = [{ latitude: 48.1, longitude: 11.5, timestamp: 1000, accuracy: 10, speed: 2, altitude: 500 }]
      mockGetLocationsByDateRange.mockResolvedValue(dbRows)

      const { result, rerender } = renderHook(({ tracking }: { tracking: boolean }) => useTodayTrack(tracking, null), {
        initialProps: { tracking: true }
      })

      await act(async () => {})
      expect(result.current.locations).toHaveLength(1)

      rerender({ tracking: false })
      await act(async () => {})
      expect(result.current.locations).toHaveLength(1)
    })
  })

  describe("appending coords", () => {
    it("appends new coords with newer timestamp", async () => {
      mockGetLocationsByDateRange.mockResolvedValueOnce([])

      // Start with no coords so DB load completes first
      const { result, rerender } = renderHook(
        ({ coords }: { coords: ReturnType<typeof makeCoords> | null }) => useTodayTrack(true, coords),
        { initialProps: { coords: null as ReturnType<typeof makeCoords> | null } }
      )

      await act(async () => {})

      rerender({ coords: makeCoords(2000) })
      expect(result.current.locations).toHaveLength(1)

      rerender({ coords: makeCoords(2010, 48.2, 11.6) })
      expect(result.current.locations).toHaveLength(2)
    })

    it("skips coords with duplicate timestamp", async () => {
      mockGetLocationsByDateRange.mockResolvedValueOnce([])

      const { result, rerender } = renderHook(
        ({ coords }: { coords: ReturnType<typeof makeCoords> | null }) => useTodayTrack(true, coords),
        { initialProps: { coords: null as ReturnType<typeof makeCoords> | null } }
      )

      await act(async () => {})

      rerender({ coords: makeCoords(2000) })
      expect(result.current.locations).toHaveLength(1)

      // Same timestamp - should be skipped
      rerender({ coords: makeCoords(2000, 48.2, 11.6) })
      expect(result.current.locations).toHaveLength(1)
    })

    it("skips coords with no timestamp", async () => {
      mockGetLocationsByDateRange.mockResolvedValueOnce([])

      const coords = { latitude: 48.1, longitude: 11.5, timestamp: 0, accuracy: 10, speed: 2, altitude: 500 }
      const { result } = renderHook(() => useTodayTrack(true, coords))

      await act(async () => {})
      expect(result.current.locations).toHaveLength(0)
    })
  })

  describe("flush batching", () => {
    it("bumps version after flush interval when coords are appended", async () => {
      mockGetLocationsByDateRange.mockResolvedValueOnce([])

      const coords1 = makeCoords(3000)
      const { result, rerender } = renderHook(
        ({ coords }: { coords: ReturnType<typeof makeCoords> | null }) => useTodayTrack(true, coords),
        {
          initialProps: { coords: coords1 }
        }
      )

      await act(async () => {})
      const versionAfterLoad = result.current.version

      const coords2 = makeCoords(3010, 48.2, 11.6)
      rerender({ coords: coords2 })

      const versionBeforeFlush = result.current.version
      expect(versionBeforeFlush).toBe(versionAfterLoad)

      await act(async () => {
        jest.advanceTimersByTime(5000)
      })

      expect(result.current.version).toBeGreaterThan(versionBeforeFlush)
    })
  })

  describe("foreground catch-up", () => {
    it("does incremental load when app comes to foreground", async () => {
      const dbRows = [{ latitude: 48.1, longitude: 11.5, timestamp: 1000, accuracy: 10, speed: 2, altitude: 500 }]
      mockGetLocationsByDateRange.mockResolvedValueOnce(dbRows)

      renderHook(() => useTodayTrack(true, null))
      await act(async () => {})

      expect(mockGetLocationsByDateRange).toHaveBeenCalledTimes(1)

      const catchUpRows = [{ latitude: 48.3, longitude: 11.7, timestamp: 1020, accuracy: 10, speed: 4, altitude: 520 }]
      mockGetLocationsByDateRange.mockResolvedValueOnce(catchUpRows)

      await act(async () => {
        appStateCallback?.("active")
      })

      expect(mockGetLocationsByDateRange).toHaveBeenCalledTimes(2)
      // Second call should use lastTimestamp as the since param
      expect(mockGetLocationsByDateRange.mock.calls[1][0]).toBe(1000)
    })

    it("keeps time order when a live point lands during the catch-up, or the map draws a line back", async () => {
      mockGetLocationsByDateRange.mockResolvedValueOnce([makeCoords(1000)])
      const { result, rerender } = renderHook(
        ({ coords }: { coords: ReturnType<typeof makeCoords> | null }) => useTodayTrack(true, coords),
        { initialProps: { coords: null as ReturnType<typeof makeCoords> | null } }
      )
      await act(async () => {})

      let answer: (rows: unknown[]) => void = () => {}
      mockGetLocationsByDateRange.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      await act(async () => appStateCallback?.("active"))
      rerender({ coords: makeCoords(1030) })
      rerender({ coords: makeCoords(1040) })
      await act(async () => answer([makeCoords(1010), makeCoords(1020), makeCoords(1030)]))

      expect(result.current.locations.map((l) => l.timestamp)).toEqual([1000, 1010, 1020, 1030, 1040])
    })

    it("does full load when app comes to foreground with no prior data", async () => {
      mockGetLocationsByDateRange.mockResolvedValue([])

      renderHook(() => useTodayTrack(true, null))
      await act(async () => {})

      await act(async () => {
        appStateCallback?.("active")
      })

      const calls = mockGetLocationsByDateRange.mock.calls
      expect(calls).toHaveLength(2)
      // Both calls are full loads (start-of-day) - much larger than a typical "since" value
      expect(calls[0][0]).toBeGreaterThan(1000000)
      expect(calls[1][0]).toBeGreaterThan(1000000)
    })

    it("reads nothing on an idle foreground within the same day, since nothing records idle", async () => {
      renderHook(() => useTodayTrack(false, null))
      await act(async () => {})
      expect(mockGetLocationsByDateRange).toHaveBeenCalledTimes(1)

      await act(async () => {
        appStateCallback?.("active")
      })

      expect(mockGetLocationsByDateRange).toHaveBeenCalledTimes(1)
    })

    it("drops yesterday's track on the first idle foreground after midnight, so the map does not keep drawing it as today's", async () => {
      jest.setSystemTime(new Date(2026, 8, 7, 23, 30))
      const dbRows = [{ latitude: 48.1, longitude: 11.5, timestamp: 1000, accuracy: 10, speed: 2, altitude: 500 }]
      mockGetLocationsByDateRange.mockResolvedValueOnce(dbRows)

      const { result } = renderHook(() => useTodayTrack(false, null))
      await act(async () => {})
      expect(result.current.locations).toHaveLength(1)

      jest.setSystemTime(new Date(2026, 8, 8, 0, 30))
      mockGetLocationsByDateRange.mockResolvedValueOnce([])
      await act(async () => {
        appStateCallback?.("active")
      })

      expect(mockGetLocationsByDateRange).toHaveBeenCalledTimes(2)
      expect(mockGetLocationsByDateRange.mock.calls[1][0]).toBeGreaterThan(1000)
      expect(result.current.locations).toHaveLength(0)
    })
  })

  describe("error handling", () => {
    it("logs error when DB load fails", async () => {
      mockGetLocationsByDateRange.mockRejectedValueOnce(new Error("DB corrupt"))

      renderHook(() => useTodayTrack(true, null))
      await act(async () => {})

      expect(logger.error).toHaveBeenCalledWith("[useTodayTrack] Failed to load locations:", expect.any(Error))
    })

    it("still works after a failed load", async () => {
      mockGetLocationsByDateRange.mockRejectedValueOnce(new Error("DB corrupt"))

      const { result } = renderHook(() => useTodayTrack(true, makeCoords(5000)))
      await act(async () => {})

      expect(result.current.locations).toHaveLength(1)
      expect(result.current.locations[0].timestamp).toBe(5000)
    })
  })

  describe("cleanup", () => {
    it("clears flush timer on unmount", async () => {
      mockGetLocationsByDateRange.mockResolvedValueOnce([])

      const coords = makeCoords(6000)
      const { unmount, rerender } = renderHook(
        ({ c }: { c: ReturnType<typeof makeCoords> }) => useTodayTrack(true, c),
        {
          initialProps: { c: coords }
        }
      )

      await act(async () => {})

      rerender({ c: makeCoords(6010, 48.2, 11.6) })

      const clearTimeoutSpy = jest.spyOn(globalThis, "clearTimeout")
      unmount()
      expect(clearTimeoutSpy).toHaveBeenCalled()
      clearTimeoutSpy.mockRestore()
    })

    it("removes AppState listener on unmount", async () => {
      mockGetLocationsByDateRange.mockResolvedValueOnce([])

      const { unmount } = renderHook(() => useTodayTrack(true, null))
      await act(async () => {})

      unmount()
      expect(mockAppStateRemove).toHaveBeenCalled()
    })
  })
})
