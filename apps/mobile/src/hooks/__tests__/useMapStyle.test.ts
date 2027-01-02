import { act, renderHook, waitFor } from "@testing-library/react-native"
import { MAP_GLYPHS_URL, MAP_STYLE_URL_LIGHT } from "../../constants"
import type { MapLayer } from "../../utils/mapLayers"
import { useMapStyle } from "../useMapStyle"

const OWN_BASEMAP = "https://tiles.example.com/style.json"
const raster: MapLayer = {
  id: "a",
  type: "raster",
  name: "Aerial",
  url: "https://aerial.example.com/{z}/{x}/{y}.png",
  attribution: "© Example",
  minZoom: 0,
  maxZoom: 18
}
const fetchMock = jest.fn()
;(globalThis as any).fetch = fetchMock

beforeEach(() => fetchMock.mockReset())
afterEach(() => jest.useRealTimers())

describe("useMapStyle", () => {
  it("draws the basemap without a layer and a style layer by its address, and asks nobody for a font", () => {
    const style = { ...raster, type: "style" as const, url: "https://styles.example.com/style.json" }
    expect(renderHook(() => useMapStyle(OWN_BASEMAP, null)).result.current).toBe(OWN_BASEMAP)
    expect(renderHook(() => useMapStyle(OWN_BASEMAP, style)).result.current).toBe(style.url)
    expect(renderHook(() => useMapStyle(MAP_STYLE_URL_LIGHT, raster)).result.current).toMatchObject({
      glyphs: MAP_GLYPHS_URL
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("takes the font from a basemap of the user's own, never from the default server", async () => {
    fetchMock.mockResolvedValue({ json: async () => ({ glyphs: "https://tiles.example.com/{fontstack}/{range}.pbf" }) })
    const { result } = renderHook(() => useMapStyle(OWN_BASEMAP, raster))

    expect(result.current).toBeUndefined()
    await waitFor(() =>
      expect(result.current).toMatchObject({ glyphs: "https://tiles.example.com/{fontstack}/{range}.pbf" })
    )
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([OWN_BASEMAP])
  })

  it("keeps the map before while it reads that font, since a map without a style loses its place", async () => {
    fetchMock.mockResolvedValue({ json: async () => ({ glyphs: "https://tiles.example.com/{fontstack}/{range}.pbf" }) })
    const drawn: unknown[] = []
    const { rerender, result } = renderHook(
      ({ layer }: { layer: MapLayer | null }) => {
        const style = useMapStyle(OWN_BASEMAP, layer)
        drawn.push(style)
        return style
      },
      { initialProps: { layer: null as MapLayer | null } }
    )
    rerender({ layer: raster })

    expect(result.current).toBe(OWN_BASEMAP)
    await waitFor(() => expect(result.current).toMatchObject({ sources: { layer: { tiles: [raster.url] } } }))
    expect(drawn).not.toContain(undefined)
  })

  it("draws the layer without a font when that basemap doesn't answer", async () => {
    jest.useFakeTimers()
    fetchMock.mockImplementation(
      (_url, { signal }) =>
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))))
    )
    const { result } = renderHook(() => useMapStyle(OWN_BASEMAP, raster))
    await act(async () => jest.advanceTimersByTime(5000))

    expect(result.current).toMatchObject({ sources: { layer: { tiles: [raster.url] } } })
    expect(result.current).not.toHaveProperty("glyphs")
  })
})
