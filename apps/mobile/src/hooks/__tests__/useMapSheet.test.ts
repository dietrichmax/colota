import { act, renderHook, waitFor } from "@testing-library/react-native"
import NativeLocationService from "../../services/NativeLocationService"
import { NEXT_POSITION, settle, sheetHeights, useMapSheet } from "../useMapSheet"

jest.mock("../../services/NativeLocationService", () => ({
  __esModule: true,
  default: { getSetting: jest.fn(), saveSetting: jest.fn() }
}))
jest.mock("../../utils/logger", () => ({ logger: { warn: jest.fn() } }))

const getSetting = NativeLocationService.getSetting as jest.Mock
const saveSetting = NativeLocationService.saveSetting as jest.Mock

const heights = sheetHeights(600, 90)

describe("sheetHeights", () => {
  it("is the header when down, half the room at half and all of it when up", () => {
    expect(heights).toEqual({ down: 90, half: 300, up: 600 })
  })

  it("keeps half at least as high as the header in a short window", () => {
    expect(sheetHeights(120, 90)).toEqual({ down: 90, half: 90, up: 120 })
    expect(sheetHeights(60, 90)).toEqual({ down: 60, half: 60, up: 60 })
  })
})

describe("settle", () => {
  it.each([
    [100, "down"],
    [240, "half"],
    [430, "half"],
    [500, "up"]
  ])("goes from %i to the nearest position without a flick", (height, expected) => {
    expect(settle(height, heights, 0)).toBe(expected)
  })

  it("goes to the next position in the direction of a flick", () => {
    expect(settle(310, heights, 0.5)).toBe("up")
    expect(settle(290, heights, -0.5)).toBe("down")
    expect(settle(100, heights, 0.5)).toBe("half")
    expect(settle(590, heights, -0.5)).toBe("half")
  })

  it("stays at the top or bottom when flicked past it", () => {
    expect(settle(600, heights, 2)).toBe("up")
    expect(settle(90, heights, -2)).toBe("down")
  })
})

it("reaches every position by pressing the handle", () => {
  expect(NEXT_POSITION[NEXT_POSITION[NEXT_POSITION.half]]).toBe("half")
  expect(new Set(Object.values(NEXT_POSITION)).size).toBe(3)
})

describe("the stored position", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    getSetting.mockResolvedValue(null)
    saveSetting.mockResolvedValue(undefined)
  })

  const open = async () => {
    const { result } = renderHook(() => useMapSheet("historySheet"))
    act(() => result.current.setRoom(600))
    await waitFor(() => expect(result.current.ready).toBe(true))
    return result
  }

  it("is half on the first visit, then the user's last choice", async () => {
    expect((await open()).current.position).toBe("half")

    getSetting.mockResolvedValue("up")
    expect((await open()).current.position).toBe("up")
    expect(getSetting).toHaveBeenCalledWith("historySheet")
  })

  it("isn't ready until the setting is read, so the sheet doesn't jump", async () => {
    getSetting.mockReturnValue(new Promise(() => {}))
    const { result } = renderHook(() => useMapSheet("historySheet"))

    act(() => result.current.setRoom(600))

    expect(result.current.ready).toBe(false)
  })

  it("is half when the setting can't be read", async () => {
    getSetting.mockRejectedValue(new Error("locked"))

    expect((await open()).current.position).toBe("half")
  })

  it("stores only the user's moves, and never down", async () => {
    const sheet = await open()

    act(() => sheet.current.setPosition("up"))
    act(() => sheet.current.move("down"))
    expect(sheet.current.position).toBe("down")
    expect(saveSetting).not.toHaveBeenCalled()

    act(() => sheet.current.move("up"))
    act(() => sheet.current.setPosition("half"))
    expect(sheet.current.position).toBe("half")
    expect(saveSetting.mock.calls).toEqual([["historySheet", "up"]])
  })
})
