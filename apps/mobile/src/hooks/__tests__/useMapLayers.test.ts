import { act, renderHook, waitFor } from "@testing-library/react-native"

jest.mock("../../utils/logger", () => ({ logger: { warn: jest.fn() } }))

jest.mock("@react-navigation/native", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => require("react").useEffect(effect, [effect])
}))

const mockService = { getMapLayers: jest.fn(), refreshMapLayers: jest.fn(), pickMapLayer: jest.fn() }
jest.mock("../../services/ColotaServerService", () => ({
  __esModule: true,
  default: {
    getMapLayers: () => mockService.getMapLayers(),
    refreshMapLayers: () => mockService.refreshMapLayers(),
    pickMapLayer: (id: string | null) => mockService.pickMapLayer(id)
  }
}))

import { useMapLayers } from "../useMapLayers"
import { logger } from "../../utils/logger"

const layer = (id: string) => ({
  id,
  type: "raster",
  name: id,
  url: `https://tiles.example.com/${id}/{z}/{x}/{y}.png?key=secret`,
  attribution: "© Example",
  minZoom: 0,
  maxZoom: 18
})
const stored = (ids: string[] | null, picked: string | null = null) => ({
  layers: ids && JSON.stringify(ids.map(layer)),
  picked
})

// Each test starts past the gap the one before it left.
let now = 0
beforeEach(() => {
  jest.clearAllMocks()
  now += 1_000_000
  jest.spyOn(Date, "now").mockImplementation(() => now)
  mockService.refreshMapLayers.mockImplementation(() => mockService.getMapLayers())
})
afterEach(() => jest.restoreAllMocks())

const ids = (layers: ReturnType<typeof useMapLayers>) => layers?.layers.map(({ id }) => id)

describe("useMapLayers", () => {
  it("is null until the picked layer is known, so a map never loads the basemap first", async () => {
    mockService.getMapLayers.mockResolvedValue(stored(["a"], "a"))
    const { result } = renderHook(() => useMapLayers())

    expect(result.current).toBeNull()
    await waitFor(() => expect(result.current?.picked?.id).toBe("a"))
  })

  it("has no layers and asks no server on a phone that isn't paired", async () => {
    mockService.getMapLayers.mockResolvedValue(null)
    const { result } = renderHook(() => useMapLayers())

    await waitFor(() => expect(result.current).toMatchObject({ layers: [], picked: null }))
    expect(mockService.refreshMapLayers).not.toHaveBeenCalled()
  })

  it("goes back to the basemap once the server no longer has the picked layer", async () => {
    mockService.getMapLayers.mockResolvedValue(stored(["a", "b"], "a"))
    mockService.refreshMapLayers.mockResolvedValue(stored(["b"], "a"))
    const { result } = renderHook(() => useMapLayers())

    await waitFor(() => expect(ids(result.current)).toEqual(["b"]))
    expect(result.current?.picked).toBeNull()
  })

  it("asks the server at most once a minute, but always on a phone that never read its layers", async () => {
    mockService.getMapLayers.mockResolvedValue(stored(["a"]))
    renderHook(() => useMapLayers())
    await waitFor(() => expect(mockService.refreshMapLayers).toHaveBeenCalledTimes(1))

    now += 59_000
    const again = renderHook(() => useMapLayers())
    await waitFor(() => expect(ids(again.result.current)).toEqual(["a"]))
    expect(mockService.refreshMapLayers).toHaveBeenCalledTimes(1)

    mockService.getMapLayers.mockResolvedValue(stored(null))
    mockService.refreshMapLayers.mockResolvedValue(stored(["b"]))
    const paired = renderHook(() => useMapLayers())
    await waitFor(() => expect(ids(paired.result.current)).toEqual(["b"]))

    now += 60_000
    renderHook(() => useMapLayers())
    await waitFor(() => expect(mockService.refreshMapLayers).toHaveBeenCalledTimes(3))
  })

  it("shows what the phone kept as picked", async () => {
    mockService.getMapLayers.mockResolvedValue(stored(["a"]))
    mockService.pickMapLayer.mockResolvedValueOnce(stored(["a"], "a")).mockResolvedValueOnce(stored(["a"]))
    const { result } = renderHook(() => useMapLayers())
    await waitFor(() => expect(ids(result.current)).toEqual(["a"]))

    await act(async () => result.current!.pick(result.current!.layers[0]))
    expect(mockService.pickMapLayer).toHaveBeenLastCalledWith("a")
    expect(result.current?.picked?.id).toBe("a")

    await act(async () => result.current!.pick(null))
    expect(mockService.pickMapLayer).toHaveBeenLastCalledWith(null)
    expect(result.current?.picked).toBeNull()
  })

  it("shows the basemap when the layers can't be read, and never logs an address with its key", async () => {
    mockService.getMapLayers.mockRejectedValue(new Error("Bad value https://tiles.example.com/?key=secret"))
    const { result } = renderHook(() => useMapLayers())

    await waitFor(() => expect(result.current).toMatchObject({ layers: [], picked: null }))
    expect(JSON.stringify((logger.warn as jest.Mock).mock.calls)).not.toContain("secret")
  })
})
