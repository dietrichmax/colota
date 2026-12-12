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

import { usePlaces } from "../usePlaces"
import { logger } from "../../utils/logger"

const LIST = JSON.stringify({
  places: [{ id: "AAAAAAAAAAAAAAAAAAAAAA", name: "Home", lat: 480_000_000, lon: 110_000_000, radius: 50, added: 1e9 }]
})

beforeEach(() => jest.clearAllMocks())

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
})
