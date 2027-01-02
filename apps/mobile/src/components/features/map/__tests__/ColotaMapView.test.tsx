import React from "react"
import { render, fireEvent, act } from "@testing-library/react-native"
import { StyleSheet } from "react-native"
import { HIT_SLOP_SM, size, space, MAX_MAP_ZOOM, MAP_SETTLE_MS, MAP_STYLE_URL_LIGHT } from "../../../../constants"

const mockSetStop = jest.fn()
const mockCameraProps = jest.fn()

jest.mock("@maplibre/maplibre-react-native", () => {
  const R = require("react")
  const { View } = require("react-native")
  return {
    __esModule: true,
    Map: (props: any) => R.createElement(View, { testID: "mapview", ...props }),
    Camera: R.forwardRef(function MockCamera(props: any, ref: any) {
      R.useImperativeHandle(ref, () => ({ setStop: mockSetStop }))
      mockCameraProps(props)
      return null
    })
  }
})

jest.mock("@react-navigation/native", () => ({
  useIsFocused: () => true
}))

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 })
}))

jest.mock("../../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors, mode: "light" })
}))

jest.mock("../../../../services/NativeLocationService", () => ({
  getSetting: jest.fn().mockResolvedValue(null)
}))

// The style fetch only feeds the attribution list; the fallback links are what the disc needs here.
;(globalThis as any).fetch = jest.fn(() => new Promise(() => {}))

import { ColotaMapView } from "../ColotaMapView"
import { MapActionButton, mapActionStyles } from "../MapActionButton"
import NativeLocationService from "../../../../services/NativeLocationService"

const padding = { top: 40, right: 64, bottom: 200, left: 16 }
const center: [number, number] = [11.5, 48.1]

function rotateMap(getByTestId: (id: string) => any, bearing = 90, pitch = 0) {
  fireEvent(getByTestId("mapview"), "regionDidChange", {
    nativeEvent: { bearing, pitch, userInteraction: true, bounds: [0, 0, 1, 1] }
  })
}

// The disc's position lands on the wrapper that paints it, above the button a reader names.
function positionOf(node: any, key: "bottom" | "right" | "top"): number | undefined {
  for (let n = node; n; n = n.parent) {
    const value = StyleSheet.flatten(n.props.style)?.[key]
    if (value !== undefined) return value
  }
  return undefined
}

function bottomOf(node: any): number | undefined {
  return positionOf(node, "bottom")
}

function rightOf(node: any): number | undefined {
  return positionOf(node, "right")
}

function topOf(node: any): number | undefined {
  return positionOf(node, "top")
}

/** Renders and lets the style URL read land, so no state update arrives after the test ends. */
async function renderLoaded(ui: React.ReactElement) {
  const view = render(ui)
  await act(async () => {})
  return view
}

describe("ColotaMapView style", () => {
  const CUSTOM_STYLE = "https://tiles.example.com/styles/light.json"
  const getSetting = NativeLocationService.getSetting as jest.Mock
  const fetchMock = globalThis.fetch as jest.Mock

  afterEach(() => getSetting.mockImplementation(() => Promise.resolve(null)))

  it("waits for the user's tile server, so a phone set to its own never asks the default one", async () => {
    fetchMock.mockClear()
    getSetting.mockImplementation((key: string) => Promise.resolve(key === "mapStyleUrlLight" ? CUSTOM_STYLE : null))
    const { queryByTestId, getByTestId } = render(<ColotaMapView initialCenter={center} />)
    expect(queryByTestId("mapview")).toBeNull()

    await act(async () => {})

    expect(getByTestId("mapview").props.mapStyle).toBe(CUSTOM_STYLE)
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([CUSTOM_STYLE])
  })

  it("draws the default map when the setting can't be read, rather than none", async () => {
    getSetting.mockImplementation(() => Promise.reject(new Error("db closed")))
    const { getByTestId } = await renderLoaded(<ColotaMapView initialCenter={center} />)

    expect(getByTestId("mapview").props.mapStyle).toBe(MAP_STYLE_URL_LIGHT)
  })

  it("is ready once the style is loaded, since a map with a missing font never finishes loading", async () => {
    const onMapReady = jest.fn()
    const { getByTestId } = await renderLoaded(<ColotaMapView initialCenter={center} onMapReady={onMapReady} />)

    fireEvent(getByTestId("mapview"), "didFinishLoadingStyle")

    expect(onMapReady).toHaveBeenCalledTimes(1)
  })
})

describe("ColotaMapView layers", () => {
  const aerial = {
    id: "a",
    type: "raster" as const,
    name: "Aerial",
    url: "https://tiles.example.com/{z}/{x}/{y}.png",
    attribution: "© Example",
    minZoom: 0,
    maxZoom: 18
  }
  const show = (layers: any) =>
    renderLoaded(<ColotaMapView initialCenter={center} controlsEnd={16} controlsTop={90} layers={layers} />)

  it("waits for the picked layer, so the basemap's server isn't asked first", async () => {
    const { queryByTestId, queryByRole } = await show(null)
    expect(queryByTestId("mapview")).toBeNull()
    expect(queryByRole("button", { name: "Map layers" })).toBeNull()
  })

  it("offers no button without layers, as on a phone that isn't paired", async () => {
    const { getByTestId, queryByRole } = await show({ layers: [], picked: null, pick: jest.fn() })
    expect(getByTestId("mapview").props.mapStyle).toBe(MAP_STYLE_URL_LIGHT)
    expect(queryByRole("button", { name: "Map layers" })).toBeNull()
  })

  it("draws the picked layer with the admin's credits as text", async () => {
    const { getByTestId, getByRole, getByText, queryByText } = await show({
      layers: [aerial],
      picked: aerial,
      pick: jest.fn()
    })
    expect(getByTestId("mapview").props.mapStyle.sources.layer.tiles).toEqual([aerial.url])

    fireEvent.press(getByRole("button", { name: "Show map attribution" }))
    expect(getByText("© Example")).toBeTruthy()
    expect(queryByText("© OpenStreetMap contributors")).toBeNull()
  })

  it("puts the compass beside the layers button, since a low map has no room for it in the column", async () => {
    const { getByTestId, getByRole } = await show({ layers: [aerial], picked: null, pick: jest.fn() })
    rotateMap(getByTestId)
    expect(rightOf(getByRole("button", { name: "Map layers" }))).toBe(16)
    expect(topOf(getByRole("button", { name: "Map layers" }))).toBe(90)
    expect(topOf(getByRole("button", { name: "Reset map rotation and tilt" }))).toBe(90)
    expect(rightOf(getByRole("button", { name: "Reset map rotation and tilt" }))).toBe(16 + size.iconColumn + space.lg)
  })
})

describe("ColotaMapView camera padding", () => {
  beforeEach(() => {
    mockSetStop.mockClear()
    mockCameraProps.mockClear()
  })

  // Points logged while standing still sit a few metres apart and only separate past street level.
  it("lets the camera zoom past street level so bunched points can be told apart", async () => {
    await renderLoaded(<ColotaMapView initialCenter={center} />)

    expect(mockCameraProps.mock.calls[0][0].maxZoom).toBeGreaterThanOrEqual(20)
  })

  it("frames the first camera inside the padding so the dock never covers the position dot", async () => {
    await renderLoaded(<ColotaMapView initialCenter={center} cameraPadding={padding} />)

    expect(mockCameraProps.mock.calls[0][0].maxZoom).toBe(MAX_MAP_ZOOM)
    expect(mockCameraProps.mock.calls[0][0].initialViewState).toEqual({
      center,
      zoom: expect.any(Number),
      padding
    })
  })

  it("reframes without animation when the padding changes, because a growing dock must not slide the map", async () => {
    const { rerender } = await renderLoaded(<ColotaMapView initialCenter={center} cameraPadding={padding} />)
    mockSetStop.mockClear()

    const grown = { ...padding, bottom: 260 }
    rerender(<ColotaMapView initialCenter={center} cameraPadding={grown} />)

    expect(mockSetStop).toHaveBeenCalledWith({ padding: grown, duration: 0 })
  })

  it("does not call the camera again for a new object holding the same insets", async () => {
    const { rerender } = await renderLoaded(<ColotaMapView initialCenter={center} cameraPadding={padding} />)
    mockSetStop.mockClear()

    rerender(<ColotaMapView initialCenter={center} cameraPadding={{ ...padding }} />)

    expect(mockSetStop).not.toHaveBeenCalled()
  })

  it("leaves the camera untouched when no padding is given, so the other map screens keep their framing", async () => {
    await renderLoaded(<ColotaMapView initialCenter={center} />)

    expect(mockCameraProps.mock.calls[0][0].initialViewState).not.toHaveProperty("padding")
    expect(mockSetStop).not.toHaveBeenCalled()
  })
})

describe("ColotaMapView idle", () => {
  afterEach(() => jest.useRealTimers())

  it("calls onIdle once the map drew no frame for a while, not once per frame", async () => {
    jest.useFakeTimers()
    const onIdle = jest.fn()
    const { getByTestId } = await renderLoaded(<ColotaMapView initialCenter={center} onIdle={onIdle} />)

    fireEvent(getByTestId("mapview"), "didFinishRenderingFrameFully")
    act(() => jest.advanceTimersByTime(MAP_SETTLE_MS - 1))
    fireEvent(getByTestId("mapview"), "didFinishRenderingFrameFully")
    act(() => jest.advanceTimersByTime(MAP_SETTLE_MS - 1))
    expect(onIdle).not.toHaveBeenCalled()

    act(() => jest.advanceTimersByTime(1))
    expect(onIdle).toHaveBeenCalledTimes(1)
  })
})

describe("ColotaMapView control slots", () => {
  const controlsBottom = 250

  it("puts the attribution disc on the base line and the compass two slots above it", async () => {
    const { getByRole, getByTestId } = await renderLoaded(
      <ColotaMapView initialCenter={center} controlsBottom={controlsBottom} />
    )
    rotateMap(getByTestId)

    expect(bottomOf(getByRole("button", { name: "Show map attribution" }))).toBe(controlsBottom)
    expect(bottomOf(getByRole("button", { name: "Reset map rotation and tilt" }))).toBe(
      controlsBottom + 2 * (size.iconColumn + space.lg)
    )
  })

  it("moves both discs in from the right edge by the column end a screen gives, clear of a side navigation bar", async () => {
    const { getByRole, getByTestId } = await renderLoaded(
      <ColotaMapView initialCenter={center} controlsBottom={controlsBottom} controlsEnd={64} />
    )
    rotateMap(getByTestId)

    expect(rightOf(getByRole("button", { name: "Show map attribution" }))).toBe(64)
    expect(rightOf(getByRole("button", { name: "Reset map rotation and tilt" }))).toBe(64)
  })

  it("gives the attribution disc the same touch slop as every other disc in the column", async () => {
    const { getByRole } = await renderLoaded(<ColotaMapView initialCenter={center} controlsBottom={controlsBottom} />)

    expect(getByRole("button", { name: "Show map attribution" }).props.hitSlop).toEqual(HIT_SLOP_SM)
  })

  it("keeps the fixed disc positions when no base line is given", async () => {
    const bare = render(
      <MapActionButton
        onPress={() => {}}
        style={mapActionStyles.right}
        accessibilityRole="button"
        accessibilityLabel="bare"
      >
        {null}
      </MapActionButton>
    )
    const defaultBottom = bottomOf(bare.getByRole("button", { name: "bare" }))
    bare.unmount()

    const { getByRole, getByTestId } = await renderLoaded(<ColotaMapView initialCenter={center} />)
    rotateMap(getByTestId)

    expect(bottomOf(getByRole("button", { name: "Show map attribution" }))).toBe(defaultBottom)
    expect(rightOf(getByRole("button", { name: "Show map attribution" }))).toBe(space.lg)
    expect(bottomOf(getByRole("button", { name: "Reset map rotation and tilt" }))).toBe(
      space.xxl + 2 * (size.iconColumn + space.lg)
    )
  })

  it("shows the compass while the map is turned or tilted and resets both with one press", async () => {
    const onCompassPress = jest.fn()
    const { queryByRole, getByRole, getByTestId } = await renderLoaded(
      <ColotaMapView initialCenter={center} onCompassPress={onCompassPress} />
    )
    const compass = { name: "Reset map rotation and tilt" }

    expect(queryByRole("button", compass)).toBeNull()
    rotateMap(getByTestId, 0, 40)
    fireEvent.press(getByRole("button", compass))
    expect(mockSetStop).toHaveBeenCalledWith(expect.objectContaining({ bearing: 0, pitch: 0 }))
    expect(onCompassPress).toHaveBeenCalledTimes(1)

    rotateMap(getByTestId, 0, 2)
    expect(queryByRole("button", compass)).toBeNull()
  })

  it("treats a bearing just below 360 as north", async () => {
    const { queryByRole, getByTestId } = await renderLoaded(<ColotaMapView initialCenter={center} />)
    const compass = { name: "Reset map rotation and tilt" }

    rotateMap(getByTestId, 359)
    expect(queryByRole("button", compass)).toBeNull()
    rotateMap(getByTestId, 350)
    expect(queryByRole("button", compass)).toBeTruthy()
  })

  it("lets the map turn and tilt unless a screen keeps north up", async () => {
    const free = await renderLoaded(<ColotaMapView initialCenter={center} />)
    expect(free.getByTestId("mapview").props).toMatchObject({ touchRotate: true, touchPitch: true })
    free.unmount()

    const fixed = await renderLoaded(<ColotaMapView initialCenter={center} northUp />)
    expect(fixed.getByTestId("mapview").props).toMatchObject({ touchRotate: false, touchPitch: false })
  })

  it("lets a swipe over a still map scroll the page and keeps its taps", async () => {
    const onPress = jest.fn()
    const view = await renderLoaded(<ColotaMapView initialCenter={center} northUp still onPress={onPress} />)
    const map = view.getByTestId("mapview")
    expect(map.props).toMatchObject({ dragPan: false, touchZoom: false, touchRotate: false, touchPitch: false })

    fireEvent(map, "press", { nativeEvent: { lngLat: center } })
    expect(onPress).toHaveBeenCalledTimes(1)
  })
})
