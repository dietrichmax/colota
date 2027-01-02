import React from "react"
import { render, fireEvent, waitFor } from "@testing-library/react-native"
import { DEFAULT_MAP_ZOOM, WORLD_MAP_ZOOM } from "../../constants"

jest.mock("../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: jest.requireActual("@colota/shared").lightColors })
}))

let mockTracking = true
let mockCoords: { latitude: number; longitude: number; accuracy: number } | null = null
jest.mock("../../contexts/TrackingProvider", () => ({
  useTracking: () => ({ tracking: mockTracking }),
  useCoords: () => mockCoords
}))

const mockGetMostRecentLocation = jest.fn()
const mockGetGeofences = jest.fn()
jest.mock("../../services/NativeLocationService", () => ({
  __esModule: true,
  default: {
    getMostRecentLocation: (...args: any[]) => mockGetMostRecentLocation(...args),
    getGeofences: (...args: any[]) => mockGetGeofences(...args)
  }
}))

jest.mock("../../components", () => {
  const R = require("react")
  const { View, Text, Pressable } = require("react-native")
  return {
    Container: ({ children }: any) => R.createElement(View, null, children),
    Button: ({ title, onPress, disabled }: any) =>
      R.createElement(
        Pressable,
        { testID: "use-location-btn", onPress, disabled, accessibilityState: { disabled } },
        R.createElement(Text, null, title)
      )
  }
})

const mockFlyTo = jest.fn()
const mockMapProps = jest.fn()
jest.mock("../../components/features/map/ColotaMapView", () => {
  const R = require("react")
  const { View, Pressable } = require("react-native")
  return {
    ColotaMapView: R.forwardRef((props: any, ref: any) => {
      R.useImperativeHandle(ref, () => ({ camera: { flyTo: mockFlyTo }, mapView: null }))
      mockMapProps(props)
      return R.createElement(
        View,
        { testID: "colota-map" },
        R.createElement(Pressable, {
          testID: "map-press",
          onPress: () => props.onPress?.({ latitude: 48.1, longitude: 11.6 })
        }),
        props.children
      )
    })
  }
})

jest.mock("../../components/features/map/GeofenceLayers", () => {
  const R = require("react")
  const { View } = require("react-native")
  return { GeofenceLayers: (props: any) => R.createElement(View, { testID: "geofence-layers", ...props }) }
})

jest.mock("../../components/features/map/ZoneCenter", () => {
  const R = require("react")
  const { View } = require("react-native")
  return { ZoneCenter: (props: any) => R.createElement(View, { testID: "zone-center", ...props }) }
})

jest.mock("../../components/features/map/UserLocationOverlay", () => {
  const R = require("react")
  const { View } = require("react-native")
  return { UserLocationOverlay: (props: any) => R.createElement(View, { testID: "user-location-overlay", ...props }) }
})

jest.mock("../../components/features/map/MapActionButton", () => {
  const R = require("react")
  const { Pressable } = require("react-native")
  return {
    MapActionButton: (props: any) =>
      R.createElement(Pressable, {
        testID: props.testID,
        accessibilityLabel: props.accessibilityLabel,
        onPress: props.onPress
      }),
    mapActionStyles: { right: {} }
  }
})

import { PlaceZoneScreen } from "../PlaceZoneScreen"
import { formatShortDistance } from "../../utils/geo"

const LIVE_FIX = { latitude: 52.5, longitude: 13.4, accuracy: 20 }

function renderScreen(params: any = { name: "Home", radius: 100 }) {
  const popTo = jest.fn()
  const view = render(<PlaceZoneScreen navigation={{ popTo } as any} route={{ params } as any} />)
  return { ...view, popTo }
}

const lastMapProps = () => mockMapProps.mock.calls[mockMapProps.mock.calls.length - 1][0]

beforeEach(() => {
  jest.clearAllMocks()
  mockTracking = true
  mockCoords = LIVE_FIX
  mockGetMostRecentLocation.mockResolvedValue(null)
  mockGetGeofences.mockResolvedValue([])
})

describe("PlaceZoneScreen", () => {
  it("cannot confirm until somewhere is picked", () => {
    const { getByTestId, getByText } = renderScreen()

    expect(getByTestId("use-location-btn").props.accessibilityState.disabled).toBe(true)
    expect(getByText("Tap the map to place the zone")).toBeTruthy()
  })

  it("reads the picked point back with the radius it will have", () => {
    const { getByTestId, getByText } = renderScreen()

    fireEvent.press(getByTestId("map-press"))

    expect(getByText(`48.10000, 11.60000 · ${formatShortDistance(100)} radius`)).toBeTruthy()
  })

  it("merges the coordinate into the editor rather than opening a second one", () => {
    const { getByTestId, popTo } = renderScreen()

    fireEvent.press(getByTestId("map-press"))
    fireEvent.press(getByTestId("use-location-btn"))

    expect(popTo).toHaveBeenCalledWith("Geofence Editor", { lat: 48.1, lon: 11.6 }, { merge: true })
  })

  it("opens on the zone being edited, not the user, when it already has a place", () => {
    const { getByText } = renderScreen({ name: "Home", radius: 50, lat: 40.7, lon: -74 })

    expect(getByText(`40.70000, -74.00000 · ${formatShortDistance(50)} radius`)).toBeTruthy()
    expect(lastMapProps().initialCenter).toEqual([-74, 40.7])
  })

  it("marks where the user stands while tracking, so the zone is placed against a position and not a guess", () => {
    const { getByTestId } = renderScreen()

    const dot = getByTestId("user-location-overlay")
    expect(dot.props.coords).toEqual(LIVE_FIX)
    expect(dot.props.isPaused).toBe(false)
    expect(lastMapProps().initialCenter).toEqual([13.4, 52.5])
    expect(mockGetMostRecentLocation).not.toHaveBeenCalled()
  })

  it("places the zone at the live fix in one tap and confirms that coordinate", () => {
    const { getByLabelText, getByTestId, getByText, popTo } = renderScreen()

    fireEvent.press(getByLabelText("Place zone at my position"))

    expect(getByText(`52.50000, 13.40000 · ${formatShortDistance(100)} radius`)).toBeTruthy()
    expect(mockFlyTo).toHaveBeenCalledWith(expect.objectContaining({ center: [13.4, 52.5] }))

    fireEvent.press(getByTestId("use-location-btn"))
    expect(popTo).toHaveBeenCalledWith("Geofence Editor", { lat: 52.5, lon: 13.4 }, { merge: true })
  })

  it("places the zone at the last known position while tracking is off and shows that position in grey", async () => {
    mockTracking = false
    mockGetMostRecentLocation.mockResolvedValue({ latitude: 48.2, longitude: 16.37, accuracy: 12 })

    const { findByTestId, getByLabelText, getByTestId, popTo } = renderScreen()

    const dot = await findByTestId("user-location-overlay")
    expect(dot.props.isPaused).toBe(true)
    expect(dot.props.coords).toEqual({ latitude: 48.2, longitude: 16.37, accuracy: 0 })
    expect(lastMapProps().initialCenter).toEqual([16.37, 48.2])

    fireEvent.press(getByLabelText("Place zone at my last known position"))
    fireEvent.press(getByTestId("use-location-btn"))
    expect(popTo).toHaveBeenCalledWith("Geofence Editor", { lat: 48.2, lon: 16.37 }, { merge: true })
  })

  it("draws the other geofences and leaves out the stored circle of the one being moved", async () => {
    mockGetGeofences.mockResolvedValue([
      { id: 1, name: "Home", lat: 40.7, lon: -74, radius: 50 },
      { id: 2, name: "Work", lat: 40.8, lon: -74, radius: 80 }
    ])
    const { getByTestId } = renderScreen({ geofenceId: 1, name: "Home", radius: 120, lat: 40.7, lon: -74 })

    const circles = () =>
      getByTestId("geofence-layers").props.fills.features.map((f: any) => [f.properties.name, f.properties.radius])
    await waitFor(() =>
      expect(circles()).toEqual([
        ["Home", 120],
        ["Work", 80]
      ])
    )
  })

  it("marks the center of the picked circle", async () => {
    const { getByTestId, queryByTestId } = renderScreen()
    expect(queryByTestId("zone-center")).toBeNull()

    fireEvent.press(getByTestId("map-press"))

    expect(getByTestId("zone-center").props).toMatchObject({ latitude: 48.1, longitude: 11.6 })
  })

  it("moves the zone when the cross or the position dot is tapped, since those taps never reach the map", () => {
    const { getByTestId, getByText } = renderScreen()
    const tap = (longitude: number, latitude: number) => ({ nativeEvent: { lngLat: [longitude, latitude] } })

    fireEvent(getByTestId("user-location-overlay"), "press", tap(13.4, 52.5))
    expect(getByText(/^52\.50000, 13\.40000/)).toBeTruthy()

    fireEvent(getByTestId("zone-center"), "press", tap(13.5, 52.6))
    expect(getByText(/^52\.60000, 13\.50000/)).toBeTruthy()
  })

  it("keeps the map open when tracking stops", () => {
    const { getByTestId, rerender, popTo } = renderScreen()
    mockTracking = false
    mockGetMostRecentLocation.mockReturnValue(new Promise(() => {}))

    rerender(<PlaceZoneScreen navigation={{ popTo } as any} route={{ params: { name: "Home", radius: 100 } } as any} />)

    expect(getByTestId("colota-map")).toBeTruthy()
    expect(getByTestId("user-location-overlay").props).toMatchObject({ coords: LIVE_FIX, isPaused: true })
  })

  it("draws no map until the saved fix is read, so it never opens on the ocean and jumps", async () => {
    mockTracking = false
    let resolve: (v: any) => void = () => {}
    mockGetMostRecentLocation.mockReturnValue(new Promise((r) => (resolve = r)))

    const { queryByTestId, findByTestId } = renderScreen()
    expect(queryByTestId("colota-map")).toBeNull()

    resolve({ latitude: 48.2, longitude: 16.37 })

    await findByTestId("colota-map")
    expect(mockMapProps.mock.calls[0][0].initialCenter).toEqual([16.37, 48.2])
    expect(mockMapProps.mock.calls[0][0].initialZoom).toBe(DEFAULT_MAP_ZOOM)
  })

  it("opens on the whole world rather than a street-level patch of sea when there is no fix at all", async () => {
    mockTracking = false
    mockCoords = null

    const { findByTestId, queryByTestId } = renderScreen()

    await findByTestId("colota-map")
    expect(lastMapProps().initialZoom).toBe(WORLD_MAP_ZOOM)
    expect(queryByTestId("user-location-overlay")).toBeNull()
    expect(queryByTestId("place-at-fix-btn")).toBeNull()
  })

  it("still opens the map when the saved fix cannot be read", async () => {
    mockTracking = false
    mockGetMostRecentLocation.mockRejectedValue(new Error("db closed"))

    const { findByTestId } = renderScreen()

    await findByTestId("colota-map")
    await waitFor(() => expect(lastMapProps().initialZoom).toBe(WORLD_MAP_ZOOM))
  })
})
