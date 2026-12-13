import { renderHook, waitFor } from "@testing-library/react-native"

jest.mock("../../utils/logger", () => ({
  logger: { error: jest.fn() }
}))

jest.mock("@react-navigation/native", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => require("react").useEffect(effect, [effect])
}))

const mockGetPlaces = jest.fn()
jest.mock("../../services/NativeLocationService", () => ({
  __esModule: true,
  default: {
    getPlaces: (...args: unknown[]) => mockGetPlaces(...args)
  }
}))

const mockSyncPlaces = jest.fn()
jest.mock("../../utils/placeSync", () => ({
  syncPlaces: (...args: unknown[]) => mockSyncPlaces(...args)
}))

import { usePlaces } from "../usePlaces"
import { logger } from "../../utils/logger"

const LIST = JSON.stringify({
  places: [{ id: "AAAAAAAAAAAAAAAAAAAAAA", name: "Home", lat: 480_000_000, lon: 110_000_000, radius: 50, added: 1e9 }]
})

beforeEach(() => {
  jest.clearAllMocks()
  mockSyncPlaces.mockResolvedValue(false)
})

describe("usePlaces", () => {
  it("is null until the read lands, so nothing offers to name a place before the list is known", async () => {
    mockGetPlaces.mockResolvedValue(LIST)
    const { result } = renderHook(() => usePlaces())

    expect(result.current).toBeNull()
    await waitFor(() => expect(result.current?.map((place) => place.name)).toEqual(["Home"]))
  })

  it("is an empty list on a phone without places, which may name its first one", async () => {
    mockGetPlaces.mockResolvedValue(null)
    const { result } = renderHook(() => usePlaces())

    await waitFor(() => expect(result.current).toEqual([]))
  })

  it("stays null and logs when the list can't be read, so the day shows without names", async () => {
    mockGetPlaces.mockResolvedValue("{")
    const { result } = renderHook(() => usePlaces())

    await waitFor(() => expect(logger.error).toHaveBeenCalled())
    expect(result.current).toBeNull()
  })

  it("reads the list again once the sync changed it, so a place named on another phone appears", async () => {
    const office = JSON.stringify({
      places: [
        { id: "BBBBBBBBBBBBBBBBBBBBBA", name: "Office", lat: 481_000_000, lon: 111_000_000, radius: 50, added: 1e9 }
      ]
    })
    mockGetPlaces.mockResolvedValueOnce(LIST).mockResolvedValueOnce(office)
    mockSyncPlaces.mockResolvedValue(true)
    const { result } = renderHook(() => usePlaces())

    await waitFor(() => expect(result.current?.map((place) => place.name)).toEqual(["Office"]))
    expect(mockSyncPlaces).toHaveBeenCalledWith()
  })

  it("keeps the list it read when the sync changed nothing", async () => {
    mockGetPlaces.mockResolvedValue(LIST)
    const { result } = renderHook(() => usePlaces())

    await waitFor(() => expect(mockSyncPlaces).toHaveBeenCalled())
    expect(mockGetPlaces).toHaveBeenCalledTimes(1)
    expect(result.current?.map((place) => place.name)).toEqual(["Home"])
  })
})
