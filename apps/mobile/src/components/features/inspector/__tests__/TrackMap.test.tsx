import React from "react"
import { render, act, fireEvent, within } from "@testing-library/react-native"
import { TrackMap, POINT_HITBOX } from "../TrackMap"
import { DEFAULT_MAP_ZOOM, MAP_ANIMATION_DURATION_MS, MAP_FLY_DURATION_MS, size, space } from "../../../../constants"
import type { LocationCoords, Trip } from "../../../../types/global"
import type { Stay } from "../../../../utils/timeline"
import { PixelRatio } from "react-native"

const mockFitBounds = jest.fn()
const mockSetStop = jest.fn()
const mockMapProps = jest.fn()
const mockQueryRenderedFeatures = jest.fn()
const mockBuildSegments = jest.fn()
const mockBuildPoints = jest.fn()

jest.mock("../../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

const mockLayers = { layers: [], picked: null, pick: jest.fn() }
jest.mock("../../../../hooks/useMapLayers", () => ({ useMapLayers: () => mockLayers }))

jest.mock("../../map/mapUtils", () => {
  const actual = jest.requireActual("../../map/mapUtils")
  return {
    ...actual,
    buildTrackSegmentsGeoJSON: (...args: any[]) => {
      mockBuildSegments(...args)
      return actual.buildTrackSegmentsGeoJSON(...args)
    },
    buildTrackPointsGeoJSON: (...args: any[]) => {
      mockBuildPoints(...args)
      return actual.buildTrackPointsGeoJSON(...args)
    }
  }
})

jest.mock("../../map/ColotaMapView", () => {
  const R = require("react")
  const { View } = require("react-native")
  return {
    __esModule: true,
    ColotaMapView: R.forwardRef(function MockColotaMapView(props: any, ref: any) {
      const onMapReady = props.onMapReady
      R.useImperativeHandle(ref, () => ({
        camera: { fitBounds: mockFitBounds, setStop: mockSetStop },
        mapView: { queryRenderedFeatures: mockQueryRenderedFeatures }
      }))
      mockMapProps(props)
      R.useEffect(() => {
        onMapReady?.()
      }, [onMapReady])
      return R.createElement(View, { testID: "MockColotaMapView" }, props.children)
    })
  }
})

jest.mock("@maplibre/maplibre-react-native", () => {
  const R = require("react")
  const { View } = require("react-native")
  const stub = (name: string) => {
    const Stub = (props: any) => R.createElement(View, { ...props, testID: props.id ?? name }, props.children)
    Stub.displayName = name
    return Stub
  }
  return {
    GeoJSONSource: stub("GeoJSONSource"),
    Images: stub("Images"),
    Layer: stub("Layer")
  }
})

jest.mock("../../../../utils/trips", () => ({
  getTripColor: (index: number) => `#trip${index}`
}))

const colors = {
  primary: "#00f",
  card: "#fff",
  border: "#ccc",
  text: "#000",
  textSecondary: "#666",
  textLight: "#999"
} as any

const cameraPadding = { top: 16, right: 72, bottom: 200, left: 16 }
const frame = { cameraPadding, controlsBottom: 180, controlsEnd: 16 }

const loc = (lat: number, lon: number, id?: number) => ({
  id,
  latitude: lat,
  longitude: lon,
  accuracy: 5,
  timestamp: 1000,
  altitude: 100,
  speed: 0,
  bearing: 0,
  battery: 80,
  battery_status: 2
})

const trip = (index: number, startIndex: number, locationCount: number): Trip => ({
  index,
  locations: [],
  startTime: 0,
  endTime: 0,
  distance: 1000,
  locationCount,
  startIndex
})

const twoTrips = {
  locations: [loc(52.5, 13.4), loc(52.51, 13.41), loc(52.6, 13.5), loc(52.61, 13.51)],
  trips: [trip(1, 0, 2), trip(2, 2, 2)]
}

const renderMap = (props: Partial<React.ComponentProps<typeof TrackMap>> = {}) =>
  render(
    <TrackMap
      locations={[loc(52.5, 13.4), loc(52.6, 13.5)]}
      colors={colors}
      trackColor="#000"
      onSelectPoint={jest.fn()}
      onFocusTrip={jest.fn()}
      {...frame}
      {...props}
    />
  )

const tapFeature = (source: any, properties: Record<string, unknown>) =>
  fireEvent(source, "press", {
    nativeEvent: { features: [{ properties, geometry: { type: "Point", coordinates: [13.4, 52.5] } }] }
  })

const tapMap = () => act(() => mockMapProps.mock.calls.at(-1)![0].onPress())
const panMap = () => act(() => mockMapProps.mock.calls.at(-1)![0].onRegionDidChange({ isUserInteraction: true }))

const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean))
type Node = { type: unknown; parent: Node | null; props: { style?: unknown } }

// Run the auto-fit synchronously, otherwise it lands after the test has torn down
beforeEach(() => {
  jest.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb: any) => {
    cb(0)
    return 0
  })
  mockFitBounds.mockClear()
  mockSetStop.mockClear()
  mockMapProps.mockClear()
  mockQueryRenderedFeatures.mockReset()
  mockBuildSegments.mockClear()
  mockBuildPoints.mockClear()
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe("TrackMap track drawing", () => {
  it("paints a casing under every trip line so any trip colour reads against the tiles", () => {
    const { getByTestId } = renderMap()

    const layers = within(getByTestId("track-segments"))
      .getAllByTestId(/^track-(casing|line)$/)
      .map((layer) => layer.props.testID)
    expect(layers).toEqual(["track-casing", "track-line"])
    expect(getByTestId("track-casing").props.style).toMatchObject({
      lineColor: colors.card,
      lineWidth: ["case", ["get", "focused"], 7, 5],
      lineCap: "round",
      lineJoin: "round"
    })
  })

  it("widens the focused trip and dims the others, so focus never rests on colour alone", () => {
    const { getByTestId } = renderMap({ ...twoTrips, focusedTripIndex: 2 })

    const line = getByTestId("track-line").props.style
    expect(line.lineWidth).toEqual(["case", ["get", "focused"], 5, 3])
    expect(line.lineOpacity).toEqual(["case", ["any", false, ["get", "focused"]], 1, 0.4])
    expect(getByTestId("track-casing").props.style.lineOpacity).toEqual(line.lineOpacity)
    const layers = within(getByTestId("track-segments"))
      .getAllByTestId(/^track-(casing|line)(-focused)?$/)
      .map((layer) => layer.props.testID)
    expect(layers).toEqual(["track-casing", "track-line", "track-casing-focused", "track-line-focused"])
    expect(getByTestId("track-line-focused").props.filter).toEqual(["==", ["get", "focused"], true])
    expect(getByTestId("track-line-focused").props.style.lineWidth).toBe(5)
    expect(getByTestId("track-casing-focused").props.style.lineWidth).toBe(7)
    expect(getByTestId("trip-start").props.style.circleOpacity).toEqual(line.lineOpacity)
    expect(getByTestId("trip-end").props.style.circleStrokeOpacity).toEqual(line.lineOpacity)

    const features = getByTestId("track-segments").props.data.features
    expect(features.map((f: any) => [f.properties.tripIndex, f.properties.focused])).toEqual([
      [1, false],
      [2, true]
    ])
  })

  it("marks every trip's start with a solid disc and its end with a ring, the mark's own two terminals", () => {
    const { getByTestId } = renderMap(twoTrips)

    const features = getByTestId("trip-terminals").props.data.features
    expect(features.map((f: any) => [f.properties.kind, f.properties.trip])).toEqual([
      ["start", 1],
      ["end", 1],
      ["start", 2],
      ["end", 2]
    ])
    expect(getByTestId("trip-start").props.filter).toEqual(["==", ["get", "kind"], "start"])
    expect(getByTestId("trip-start").props.style).toMatchObject({
      circleColor: ["get", "color"],
      circleStrokeColor: colors.card
    })
    expect(getByTestId("trip-end").props.filter).toEqual(["==", ["get", "kind"], "end"])
    expect(getByTestId("trip-end").props.style).toMatchObject({
      circleColor: colors.card,
      circleStrokeColor: ["get", "color"]
    })
  })

  it("marks the one trip of a Trip Detail map in its track colour when no trips are given", () => {
    const { getByTestId } = renderMap({ trips: undefined, trackColor: "#abc" })

    const features = getByTestId("trip-terminals").props.data.features
    expect(features.map((f: any) => [f.properties.kind, f.properties.color])).toEqual([
      ["start", "#abc"],
      ["end", "#abc"]
    ])
  })

  // A trip end where an earlier stay's ring stands, such as an evening return home with no stay after it, must not cover its number.
  it("mounts every layer with the map, a trip's ends under the rings and the focused trip's again above them", () => {
    const { getByTestId, getAllByTestId } = renderMap({ ...twoTrips, stays: [] })

    const layers = getAllByTestId(
      /^(track-(casing|line)(-focused)?|track-point-circles|stay-(ring-plain|label|ring)|trip-(start|end)(-focused)?|highlight-circle)$/
    ).map((layer) => layer.props.testID)
    expect(layers).toEqual([
      "track-casing",
      "track-line",
      "track-casing-focused",
      "track-line-focused",
      "track-point-circles",
      "trip-start",
      "trip-end",
      "stay-ring-plain",
      "stay-label",
      "stay-ring",
      "trip-start-focused",
      "trip-end-focused",
      "highlight-circle"
    ])
    expect(getByTestId("stays").props.data.features).toEqual([])
    expect(getByTestId("trip-start-focused").props.filter).toEqual([
      "all",
      ["==", ["get", "kind"], "start"],
      ["==", ["get", "focused"], true]
    ])
    expect(getByTestId("trip-end-focused").props.filter).toEqual([
      "all",
      ["==", ["get", "kind"], "end"],
      ["==", ["get", "focused"], true]
    ])
  })

  it("anchors each layer on the one below it, so a style reload such as a dark mode switch keeps rings above points", () => {
    const chain = (props: Partial<React.ComponentProps<typeof TrackMap>>) =>
      renderMap({ ...twoTrips, ...props })
        .getAllByTestId(
          /^(track-(casing|line)(-focused)?|track-point-circles|stay-(ring-plain|label|ring)|trip-(start|end)(-focused)?|highlight-circle)$/
        )
        .map((layer) => [layer.props.testID, layer.props.afterId])

    const history = chain({ stays: [] })
    expect(history).toHaveLength(13)
    expect(history[0]).toEqual(["track-casing", undefined])
    history.slice(1).forEach(([, afterId], i) => expect(afterId).toBe(history[i][0]))
    // Trip Detail draws no stays, so its focused ends sit on the trip ends instead.
    expect(chain({}).find(([id]) => id === "trip-start-focused")).toEqual(["trip-start-focused", "trip-end"])
  })

  it("draws every trip at full strength while nothing is focused", () => {
    const { getByTestId } = renderMap(twoTrips)

    expect(getByTestId("track-line").props.style.lineOpacity).toEqual([
      "case",
      ["any", true, ["get", "focused"]],
      1,
      0.4
    ])
  })

  it("keeps points aligned with their trip when segmentTrips dropped a segment", () => {
    // Points 2-4 were dropped by segmentTrips
    const locations = [loc(52.5, 13.4), loc(52.51, 13.4), loc(52.6, 13.4), loc(52.6, 13.4), loc(52.6, 13.4), loc(52.7, 13.4), loc(52.71, 13.4)] // prettier-ignore
    const trips = [trip(1, 0, 2), trip(2, 5, 2)]

    renderMap({ locations, trips, trackColor: "#track", fitVersion: 1 })

    const options = mockBuildSegments.mock.calls[0][2]
    expect(options.locationColors).toEqual(["#trip1", "#trip1", "#track", "#track", "#track", "#trip2", "#trip2"])
    expect(options.locationTrips).toEqual([1, 1, -1, -1, -1, 2, 2])
    expect([...options.skipIndices].sort((a: number, b: number) => a - b)).toEqual([2, 3, 4, 5])
  })
})

describe("TrackMap points", () => {
  const points = (props: Partial<React.ComponentProps<typeof TrackMap>>) =>
    renderMap({ ...twoTrips, ...props }).getByTestId("track-point-circles").props
  const hasNote = ["!=", ["get", "note"], ""]

  // Points would take the taps meant for trips next to a stay.
  it("shows a day's points only when zoomed in, except points with a note", () => {
    expect(points({}).filter).toEqual(["any", hasNote, [">=", ["zoom"], DEFAULT_MAP_ZOOM + 1]])
  })

  it("shows all points in recorded order on Trip Detail", () => {
    const { filter, style } = points({ trips: undefined })
    expect(filter).toEqual(["any", hasNote, [">=", ["zoom"], 0]])
    expect(style).not.toHaveProperty("circleSortKey")
  })

  it("draws the focused trip's points on top and dims the others", () => {
    const { style } = points({ focusedTripIndex: 2 })
    const lit = ["any", false, ["==", ["get", "tripIndex"], 2]]

    expect(style.circleSortKey).toEqual(["case", lit, 1, 0])
    expect(style.circleStrokeOpacity).toEqual(["case", lit, 1, 0.4])
  })

  it("dims all points only while a stay is picked", () => {
    const stay = { key: 1, latitude: 52.5, longitude: 13.4, start: 1, end: 2, number: 1 } as unknown as Stay
    const picked = points({
      stays: [{ ...stay, from: loc(52.5, 13.4), to: loc(52.5, 13.4) } as Stay],
      pickedStayKey: 1
    })
    expect(picked.style.circleStrokeOpacity).toEqual(["case", ["any", false], 1, 0.4])
    expect(points({}).style.circleStrokeOpacity).toEqual(["case", ["any", true], 1, 0.4])
  })
})

describe("TrackMap point targets and selection", () => {
  it("gives every point a 48 dp touch target", () => {
    const { getByTestId } = renderMap()

    const half = size.touch / 2
    expect(POINT_HITBOX).toEqual({ top: half, right: half, bottom: half, left: half })
    expect(getByTestId("track-points").props.hitbox).toEqual(POINT_HITBOX)
  })

  it("hands a tapped point to the screen instead of opening anything itself", () => {
    const onSelectPoint = jest.fn()
    const { getByTestId, queryByTestId, queryByText } = renderMap({ onSelectPoint })

    tapFeature(getByTestId("track-points"), { id: 42, color: "#000" })

    expect(onSelectPoint).toHaveBeenCalledWith(42)
    expect(queryByTestId("popup-note-input")).toBeNull()
    expect(queryByText(/Trip 1/)).toBeNull()
    expect(queryByText("Speed")).toBeNull()
  })

  it("ignores a tap on a point with no row id, because nothing downstream can name it", () => {
    const onSelectPoint = jest.fn()
    const { getByTestId } = renderMap({ onSelectPoint })

    tapFeature(getByTestId("track-points"), { id: -1, color: "#000" })

    expect(onSelectPoint).not.toHaveBeenCalled()
  })

  it("rings the selected point on the card surface so it stands out from its neighbours", () => {
    const { getByTestId } = renderMap({
      ...twoTrips,
      locations: twoTrips.locations.map((l, i) => ({ ...l, id: i + 1 })),
      selectedPointId: 3
    })

    const ring = getByTestId("highlight-point").props.data.features[0]
    expect(ring.properties).toEqual({ color: "#trip2", visible: 1 })
    expect(ring.geometry.coordinates).toEqual([13.5, 52.6])
    expect(getByTestId("highlight-circle").props.style.circleStrokeColor).toBe(colors.card)
  })
})

describe("TrackMap trip focus", () => {
  it("focuses the trip whose line was tapped, a beat later, in case the tap also hit a point", () => {
    jest.useFakeTimers()
    const onFocusTrip = jest.fn()
    const { getByTestId } = renderMap({ ...twoTrips, onFocusTrip })

    tapFeature(getByTestId("track-segments"), { tripIndex: 2, color: "#trip2", focused: false })
    expect(onFocusTrip).not.toHaveBeenCalled()
    act(() => {
      jest.advanceTimersByTime(100)
    })

    expect(onFocusTrip).toHaveBeenCalledWith(2)
    jest.useRealTimers()
  })

  it("prefers the focused trip's line where two trips share a road", () => {
    jest.useFakeTimers()
    const onFocusTrip = jest.fn()
    const { getByTestId } = renderMap({ ...twoTrips, onFocusTrip, focusedTripIndex: 1 })

    fireEvent(getByTestId("track-segments"), "press", {
      nativeEvent: {
        features: [{ properties: { tripIndex: 2, focused: false } }, { properties: { tripIndex: 1, focused: true } }]
      }
    })
    act(() => {
      jest.advanceTimersByTime(100)
    })

    expect(onFocusTrip).toHaveBeenCalledWith(1)
    jest.useRealTimers()
  })

  it("opens the point and leaves the focus alone when one tap lands on a point and its line, in either order", () => {
    jest.useFakeTimers()
    const onFocusTrip = jest.fn()
    const onSelectPoint = jest.fn()
    const { getByTestId } = renderMap({ ...twoTrips, onFocusTrip, onSelectPoint })

    tapFeature(getByTestId("track-segments"), { tripIndex: 2 })
    tapFeature(getByTestId("track-points"), { id: 7, color: "#trip2" })
    act(() => {
      jest.advanceTimersByTime(300)
    })
    expect(onSelectPoint).toHaveBeenCalledWith(7)
    expect(onFocusTrip).not.toHaveBeenCalled()

    tapFeature(getByTestId("track-points"), { id: 8, color: "#trip2" })
    tapFeature(getByTestId("track-segments"), { tripIndex: 1 })
    act(() => {
      jest.advanceTimersByTime(300)
    })
    expect(onSelectPoint).toHaveBeenLastCalledWith(8)
    expect(onFocusTrip).not.toHaveBeenCalled()
    jest.useRealTimers()
  })

  // Trip colours repeat, so trips 1 and 7 look the same.
  it("prefers the focused trip's point where two trips share a road", () => {
    const onSelectPoint = jest.fn()
    const { getByTestId } = renderMap({ ...twoTrips, onSelectPoint, focusedTripIndex: 7 })

    fireEvent(getByTestId("track-points"), "press", {
      nativeEvent: {
        features: [
          { properties: { id: 1, tripIndex: 1, color: "#a" }, geometry: { type: "Point", coordinates: [13.4, 52.5] } },
          { properties: { id: 2, tripIndex: 7, color: "#a" }, geometry: { type: "Point", coordinates: [13.4, 52.5] } }
        ]
      }
    })

    expect(onSelectPoint).toHaveBeenCalledWith(2)
  })

  describe("while trips are selected", () => {
    beforeEach(() => jest.useFakeTimers())
    afterEach(() => jest.useRealTimers())
    const settle = () => act(() => jest.advanceTimersByTime(300))
    const press = (source: any, tripIndexes: number[]) => {
      const features = tripIndexes.map((tripIndex) => ({ properties: { id: 7, tripIndex } }))
      fireEvent(source, "press", { nativeEvent: { features } })
    }

    it("widens every selected trip, keeps the rings beside them bright and dims the rest", () => {
      const ends = [1000, 2000, 3000].map((startTime) => ({ startTime, endTime: startTime + 500 }))
      const trips = ends.map((times, i) => ({ ...trip(i + 1, i * 2, 2), ...times }))
      const locations = trips.flatMap((_, i) => [loc(52 + i, 13), loc(52.1 + i, 13.1)])
      const stays = [1, 2].map((number) => ({
        key: number,
        number,
        latitude: 50,
        longitude: 10,
        from: { ...loc(50, 10), timestamp: trips[number - 1].endTime },
        to: { ...loc(50, 10), timestamp: trips[number].startTime }
      })) as unknown as Stay[]
      const { getByTestId } = renderMap({ locations, trips, stays, selectedTrips: new Set([2, 3]) })

      const flags = (id: string, flag: string) =>
        getByTestId(id).props.data.features.map((f: any) => f.properties[flag])
      expect(flags("track-segments", "focused")).toEqual([false, true, true])
      expect(flags("trip-terminals", "focused")).toEqual([false, false, true, true, true, true])
      expect(flags("stays", "beside")).toEqual([true, true])
      expect(getByTestId("track-line").props.style.lineOpacity).toEqual([
        "case",
        ["any", false, ["get", "focused"]],
        1,
        0.4
      ])
    })

    it("takes no taps on points, so they reach the trip's line", () => {
      const { getByTestId } = renderMap({ ...twoTrips, selectedTrips: new Set([1]) })

      expect(getByTestId("track-points").props.onPress).toBeUndefined()
      expect(getByTestId("track-segments").props.onPress).toBeDefined()
    })

    it("prefers an unselected trip where trips share a road", () => {
      const onFocusTrip = jest.fn()
      const { getByTestId } = renderMap({ ...twoTrips, onFocusTrip, selectedTrips: new Set([1]) })

      press(getByTestId("track-segments"), [1, 2])
      settle()

      expect(onFocusTrip).toHaveBeenCalledWith(2)
    })
  })

  it("clears focus and selection on an empty tap, but not for the tap that just landed on a feature", () => {
    const onFocusTrip = jest.fn()
    const onSelectPoint = jest.fn()
    const now = jest.spyOn(Date, "now")
    const { getByTestId } = renderMap({ ...twoTrips, onFocusTrip, onSelectPoint, focusedTripIndex: 1 })

    now.mockReturnValue(1000)
    tapFeature(getByTestId("track-segments"), { tripIndex: 1 })
    now.mockReturnValue(1100)
    tapMap()
    expect(onFocusTrip).not.toHaveBeenCalledWith(null)
    expect(onSelectPoint).not.toHaveBeenCalled()

    now.mockReturnValue(1300)
    tapMap()
    expect(onFocusTrip).toHaveBeenCalledWith(null)
    expect(onSelectPoint).toHaveBeenCalledWith(null)
  })
})

describe("TrackMap stays", () => {
  const stay = (key: number, number: number, latitude: number): Stay => ({
    from: { latitude, longitude: 13.45, timestamp: key } as LocationCoords,
    to: { latitude, longitude: 13.45, timestamp: key + 600 } as LocationCoords,
    latitude,
    longitude: 13.45,
    key,
    number,
    place: null
  })
  const stays = [stay(1100, 1, 52.55), stay(1300, 2, 52.58)]

  it("draws each stay as a ring with its number and marks the picked one", () => {
    const { getByTestId } = renderMap({ ...twoTrips, stays, pickedStayKey: 1300 })

    expect(getByTestId("stays").props.data.features.map((f: any) => f.properties)).toEqual([
      { key: 1100, keyText: "1100", number: 1, picked: false, beside: false },
      { key: 1300, keyText: "1300", number: 2, picked: true, beside: false }
    ])
  })

  it("draws the browser's ring in the theme's colours, the same size when picked, since the dock and the dimming already say which", () => {
    const { getByTestId } = renderMap({ ...twoTrips, stays, pickedStayKey: 1300 })

    const ring = getByTestId("stay-ring").props.style
    expect(ring.iconImage).toBe("stay-ring-#fff-#00f")
    expect(ring.iconSize).toBeUndefined()
    expect(ring.textSize).toBe(13)
    expect(getByTestId("Images").props.images).toEqual({
      "stay-ring-#fff-#00f": {
        source: { uri: expect.stringMatching(/^data:image\/png;base64,/), scale: PixelRatio.get() }
      }
    })
  })

  it("puts the number in the ring's own symbol, so a ring that would cover another hides with it, the picked one and then the lower number winning", () => {
    const ring = renderMap({ ...twoTrips, stays }).getByTestId("stay-ring")

    expect(ring.props.type).toBe("symbol")
    expect(ring.props.style.textField).toEqual(["to-string", ["get", "number"]])
    expect([ring.props.style.iconAllowOverlap, ring.props.style.textAllowOverlap]).toEqual([undefined, undefined])
    expect(ring.props.style.symbolSortKey).toEqual([
      "case",
      ["any", ["get", "picked"], ["get", "beside"]],
      0,
      ["get", "number"]
    ])
  })

  it("draws the rings without text in their own source, so they show and take taps when the font is missing", () => {
    const onPickStay = jest.fn()
    const { getByTestId } = renderMap({ ...twoTrips, stays, pickedStayKey: 1300, onPickStay })

    expect(getByTestId("stays-plain").props.data).toBe(getByTestId("stays").props.data)
    const { iconImage, iconOpacity, symbolSortKey } = getByTestId("stay-ring").props.style
    const plain = within(getByTestId("stays-plain")).getByTestId("stay-ring-plain")
    expect(plain.props.style).toEqual({ iconImage, iconOpacity, symbolSortKey })

    tapFeature(getByTestId("stays-plain"), { key: 1100, picked: false, beside: false })
    expect(onPickStay).toHaveBeenCalledWith(1100)
  })

  // Native reads a number in a filter as a float, so a key of 1.77e9 seconds would match no stay.
  it("names only the stays whose ring the map drew once it settles, matched by text, so a hidden ring's name never stands under its neighbour", async () => {
    mockQueryRenderedFeatures.mockResolvedValue([
      { properties: { key: 1765612345 } },
      { properties: { key: 1100 } },
      { properties: { key: 1765612345 } }
    ])
    const { getByTestId } = renderMap({ ...twoTrips, stays: [...stays, stay(1765612345, 3, 52.6)] })
    const namedKeys = () => getByTestId("stay-label").props.filter[2][2][1]
    expect(namedKeys()).toEqual([])

    await act(async () => mockMapProps.mock.calls.at(-1)![0].onIdle())

    expect(mockQueryRenderedFeatures).toHaveBeenCalledWith({ layers: ["stay-ring"] })
    expect(namedKeys()).toEqual(["1100", "1765612345"])
  })

  it("keeps the names when the map answers with no ring, as it does while another screen covers it", async () => {
    mockQueryRenderedFeatures.mockResolvedValueOnce([{ properties: { key: 1100 } }]).mockResolvedValueOnce([])
    const { getByTestId } = renderMap({ ...twoTrips, stays })

    await act(async () => mockMapProps.mock.calls.at(-1)![0].onIdle())
    await act(async () => mockMapProps.mock.calls.at(-1)![0].onIdle())

    expect(getByTestId("stay-label").props.filter[2][2][1]).toEqual(["1100"])
  })

  it("reads no drawn stays on Trip Detail or a day without stays, which draw none", () => {
    renderMap(twoTrips)
    expect(mockMapProps.mock.calls.at(-1)![0].onIdle).toBeUndefined()

    renderMap({ ...twoTrips, stays: [] })
    expect(mockMapProps.mock.calls.at(-1)![0].onIdle).toBeUndefined()
  })

  it("names a named stay under its ring, cut short, and lets the picked one and then the lower number win a collision", () => {
    const named = (key: number, number: number, name: string): Stay => ({
      ...stay(key, number, 52.55),
      place: { id: "AAAAAAAAAAAAAAAAAAAAAA", name, latitude: 52.55, longitude: 13.45, radius: 50, added: 0 }
    })
    const { getByTestId } = renderMap({
      ...twoTrips,
      stays: [
        named(1100, 1, "Home"),
        stay(1300, 2, 52.58),
        named(1500, 3, "The bakery at the corner of the market"),
        named(1700, 4, "Grandma's garden in town"),
        named(1900, 5, "abcdefghijklmnopqrstuv🍕xy")
      ]
    })

    expect(getByTestId("stays").props.data.features.map((f: any) => f.properties.name)).toEqual([
      "Home",
      undefined,
      "The bakery at the corne…",
      "Grandma's garden in town",
      "abcdefghijklmnopqrstuv🍕…"
    ])
    const label = getByTestId("stay-label")
    expect(label.props.filter).toEqual(["all", ["has", "name"], ["in", ["get", "keyText"], ["literal", []]]])
    expect(label.props.style.textAllowOverlap).toBeUndefined()
    expect(label.props.style.symbolSortKey).toEqual([
      "case",
      ["any", ["get", "picked"], ["get", "beside"]],
      0,
      ["get", "number"]
    ])
  })

  it("hides trip ends that are under a stay's ring", () => {
    // Trip 1 ends and trip 2 starts about 26 m apart, both under the one ring between them.
    const locations = [loc(52.5, 13.4), loc(52.55, 13.45), loc(52.5502, 13.4502), loc(52.6, 13.5)]
    const [, end1, start2] = locations
    const between: Stay = { ...stay(1100, 1, end1.latitude), longitude: end1.longitude, from: end1, to: start2 }
    const ends = (focusedTripIndex: number | null) =>
      renderMap({ locations, trips: twoTrips.trips, stays: [between], focusedTripIndex })
        .getByTestId("trip-terminals")
        .props.data.features.map((f: any) => [f.properties.kind, f.properties.trip])

    const open = [
      ["start", 1],
      ["end", 2]
    ]
    expect(ends(null)).toEqual(open)
    expect(ends(2)).toEqual(open)
  })

  it("dims all stays except the two at the focused trip's ends", () => {
    const at = (timestamp: number) => ({ ...loc(52.5, 13.4), timestamp })
    const between = (key: number, from: number, to: number) => ({ ...stay(key, 1, 52.5), from: at(from), to: at(to) })
    const { getByTestId } = renderMap({
      ...twoTrips,
      trips: [twoTrips.trips[0], { ...twoTrips.trips[1], startTime: 2000, endTime: 3000 }],
      stays: [between(1, 100, 900), between(2, 1500, 2000), between(3, 3000, 4000)],
      focusedTripIndex: 2
    })

    expect(getByTestId("stays").props.data.features.map((f: any) => f.properties.beside)).toEqual([false, true, true])
    expect(getByTestId("stay-ring").props.style.iconOpacity).toEqual([
      "case",
      ["any", false, ["any", ["get", "picked"], ["get", "beside"]]],
      1,
      0.4
    ])
  })

  it("keeps a trip end that lies away from the ring, as after a gap where the next trip starts elsewhere", () => {
    const [, end1, start2] = twoTrips.locations
    const atEnd: Stay = { ...stay(1100, 1, end1.latitude), longitude: end1.longitude, from: end1, to: start2 }

    const features = renderMap({ ...twoTrips, stays: [atEnd] }).getByTestId("trip-terminals").props.data.features

    expect(features.map((f: any) => [f.properties.kind, f.properties.trip])).toEqual([
      ["start", 1],
      ["start", 2],
      ["end", 2]
    ])
  })

  it("hands a tapped ring to the screen, and the point and line under it give way", () => {
    jest.useFakeTimers()
    const onPickStay = jest.fn()
    const onSelectPoint = jest.fn()
    const onFocusTrip = jest.fn()
    const { getByTestId } = renderMap({ ...twoTrips, stays, onPickStay, onSelectPoint, onFocusTrip })

    tapFeature(getByTestId("track-segments"), { tripIndex: 2 })
    tapFeature(getByTestId("stays"), { key: 1100, picked: false, beside: false })
    tapFeature(getByTestId("track-points"), { id: 7, color: "#trip2" })
    act(() => {
      jest.advanceTimersByTime(300)
    })

    expect(onPickStay).toHaveBeenCalledWith(1100)
    expect(onSelectPoint).not.toHaveBeenCalled()
    expect(onFocusTrip).not.toHaveBeenCalled()
    jest.useRealTimers()
  })

  it("keeps the picked ring where two overlap, since it is drawn on top", () => {
    const onPickStay = jest.fn()
    const { getByTestId } = renderMap({ ...twoTrips, stays, pickedStayKey: 1300, onPickStay })

    fireEvent(getByTestId("stays"), "press", {
      nativeEvent: {
        features: [
          {
            properties: { key: 1100, picked: false, beside: false },
            geometry: { type: "Point", coordinates: [13.45, 52.55] }
          },
          {
            properties: { key: 1300, picked: true, beside: false },
            geometry: { type: "Point", coordinates: [13.45, 52.58] }
          }
        ]
      }
    })

    expect(onPickStay).toHaveBeenCalledWith(1300)
  })

  it("puts the stay down on an empty tap", () => {
    const onPickStay = jest.fn()
    const now = jest.spyOn(Date, "now").mockReturnValue(1000)
    renderMap({ ...twoTrips, stays, pickedStayKey: 1100, onPickStay })

    now.mockReturnValue(5000)
    tapMap()

    expect(onPickStay).toHaveBeenCalledWith(null)
  })

  it("flies to the picked stay when a fit is requested, before a focused trip or the day, so the eye can follow", () => {
    renderMap({ ...twoTrips, stays, pickedStayKey: 1300, focusedTripIndex: 1, fitVersion: 1 })

    expect(mockFitBounds).not.toHaveBeenCalled()
    expect(mockSetStop).toHaveBeenCalledWith(
      expect.objectContaining({ center: [13.45, 52.58], duration: MAP_FLY_DURATION_MS, easing: "fly" })
    )
  })
})

describe("TrackMap camera", () => {
  it("frames the day inside the caller's padding, clear of the dock and the disc column", () => {
    renderMap({ fitVersion: 1 })

    expect(mockFitBounds).toHaveBeenCalledWith([13.4, 52.5, 13.5, 52.6], {
      padding: cameraPadding,
      duration: MAP_FLY_DURATION_MS
    })
  })

  it("frames only the focused trip when a fit is requested while one is focused", () => {
    renderMap({ ...twoTrips, focusedTripIndex: 2, fitVersion: 1 })

    expect(mockFitBounds).toHaveBeenCalledWith([13.5, 52.6, 13.51, 52.61], expect.anything())
  })

  it("fits again when switching from an empty day to a day with points", () => {
    const locsA = [loc(48.1, 11.5), loc(48.2, 11.6)]
    const locsB = [loc(52.5, 13.4), loc(52.6, 13.5)]

    const { rerender } = render(
      <TrackMap
        locations={locsA}
        colors={colors}
        trackColor="#000"
        fitVersion={1}
        onSelectPoint={jest.fn()}
        onFocusTrip={jest.fn()}
        {...frame}
      />
    )
    expect(mockFitBounds).toHaveBeenCalledTimes(1)

    act(() => {
      rerender(
        <TrackMap
          locations={[]}
          colors={colors}
          trackColor="#000"
          fitVersion={2}
          onSelectPoint={jest.fn()}
          onFocusTrip={jest.fn()}
          {...frame}
        />
      )
    })
    expect(mockFitBounds).toHaveBeenCalledTimes(1)

    act(() => {
      rerender(
        <TrackMap
          locations={locsB}
          colors={colors}
          trackColor="#000"
          fitVersion={3}
          onSelectPoint={jest.fn()}
          onFocusTrip={jest.fn()}
          {...frame}
        />
      )
    })
    expect(mockFitBounds).toHaveBeenCalledTimes(2)
  })

  // Points logged in one spot sit metres apart; fitting them exactly would open the day at building level with no streets.
  it("widens a few-metre cluster to street level before fitting, around the same centre", () => {
    renderMap({ locations: [loc(52.5, 13.4), loc(52.50003, 13.40004)], fitVersion: 1 })

    const [[west, south, east, north]] = mockFitBounds.mock.calls[0]
    expect(east - west).toBeCloseTo(0.001, 6)
    expect((east + west) / 2).toBeCloseTo(13.40002, 6)
    expect([south, north]).toEqual([52.5, 52.50003])
  })

  it("centres a lone point at a fixed zoom instead of fitting a zero-extent box", () => {
    renderMap({ locations: [loc(52.5, 13.4)], fitVersion: 1 })

    expect(mockFitBounds).not.toHaveBeenCalled()
    expect(mockSetStop).toHaveBeenCalledWith(
      expect.objectContaining({ center: [13.4, 52.5], zoom: DEFAULT_MAP_ZOOM, padding: cameraPadding })
    )
  })

  it("fits the picked point instead of the day", () => {
    renderMap({
      locations: [loc(52.5, 13.4, 1), loc(52.6, 13.5, 2), loc(52.7, 13.6, 3)],
      selectedPointId: 2,
      fitVersion: 1
    })

    expect(mockSetStop).toHaveBeenCalledWith(expect.objectContaining({ center: [13.5, 52.6], zoom: DEFAULT_MAP_ZOOM }))
    expect(mockFitBounds).not.toHaveBeenCalled()
  })

  it("doesn't move the camera when a point is picked on the map", () => {
    const locations = [loc(52.5, 13.4, 1), loc(52.6, 13.5, 2)]
    const { rerender } = renderMap({ locations, fitVersion: 1 })
    mockFitBounds.mockClear()

    rerender(
      <TrackMap
        locations={locations}
        colors={colors}
        trackColor="#000"
        fitVersion={1}
        selectedPointId={2}
        onSelectPoint={jest.fn()}
        onFocusTrip={jest.fn()}
        {...frame}
      />
    )

    expect(mockSetStop).not.toHaveBeenCalled()
    expect(mockFitBounds).not.toHaveBeenCalled()
  })

  describe("when the camera padding changes", () => {
    const locations = [loc(52.5, 13.4), loc(52.6, 13.5)]
    const lowered = { ...cameraPadding, bottom: 90 }
    const map = (padding: typeof cameraPadding) => (
      <TrackMap
        locations={locations}
        colors={colors}
        trackColor="#000"
        fitVersion={1}
        onSelectPoint={jest.fn()}
        onFocusTrip={jest.fn()}
        {...frame}
        cameraPadding={padding}
      />
    )

    it("fits the same track again with the sheet's duration", () => {
      const { rerender } = render(map(cameraPadding))
      const [day] = mockFitBounds.mock.calls[0]
      mockFitBounds.mockClear()

      rerender(map(lowered))

      expect(mockFitBounds.mock.calls).toEqual([[day, { padding: lowered, duration: MAP_ANIMATION_DURATION_MS }]])
    })

    it("doesn't refit after the user moved the map", () => {
      const { rerender } = render(map(cameraPadding))
      mockFitBounds.mockClear()
      panMap()

      rerender(map(lowered))

      expect(mockFitBounds).not.toHaveBeenCalled()
    })
  })
})

describe("TrackMap fit-the-day disc", () => {
  it("shows after the user moved the map", () => {
    const { queryByRole, getByRole } = renderMap({ fitVersion: 1 })
    expect(queryByRole("button")).toBeNull()

    panMap()

    const button = getByRole("button")
    expect(button.props.accessibilityLabel).toBe("Fit the day")
    fireEvent.press(button)
    expect(mockFitBounds).toHaveBeenCalledTimes(2)
    expect(queryByRole("button")).toBeNull()
  })

  it("fits the whole day after a trip was picked or cleared", () => {
    const onFocusTrip = jest.fn()
    const map = (focusedTripIndex: number | null, fitVersion: number) => (
      <TrackMap
        {...twoTrips}
        colors={colors}
        trackColor="#000"
        fitVersion={fitVersion}
        focusedTripIndex={focusedTripIndex}
        onSelectPoint={jest.fn()}
        onFocusTrip={onFocusTrip}
        {...frame}
      />
    )
    const { rerender, getByRole, queryByRole } = render(map(null, 1))
    rerender(map(2, 2))
    fireEvent.press(getByRole("button"))
    expect(mockFitBounds).toHaveBeenLastCalledWith([13.4, 52.5, 13.51, 52.61], expect.anything())
    expect(onFocusTrip).toHaveBeenCalledWith(null)
    rerender(map(null, 2))
    expect(queryByRole("button")).toBeNull()

    rerender(map(2, 3))
    rerender(map(null, 3))
    onFocusTrip.mockClear()
    fireEvent.press(getByRole("button"))
    expect(onFocusTrip).not.toHaveBeenCalled()
  })

  it("clears a picked stay but not a picked point", () => {
    const onPickStay = jest.fn()
    const onFocusTrip = jest.fn()
    const onSelectPoint = jest.fn()
    const from = loc(52.5, 13.4)
    const stay = { key: 1, latitude: 52.5, longitude: 13.4, number: 1, from, to: from } as unknown as Stay
    const handlers = { onPickStay, onFocusTrip, onSelectPoint }
    const onStay = renderMap({ ...twoTrips, ...handlers, stays: [stay], pickedStayKey: 1, fitVersion: 1 })
    fireEvent.press(onStay.getByRole("button"))
    expect(onPickStay).toHaveBeenCalledWith(null)
    onStay.unmount()
    onPickStay.mockClear()

    const onPoint = renderMap({
      ...handlers,
      locations: [loc(52.5, 13.4, 1), loc(52.6, 13.5, 2)],
      selectedPointId: 2,
      fitVersion: 1
    })
    fireEvent.press(onPoint.getByRole("button"))
    for (const handler of Object.values(handlers)) expect(handler).not.toHaveBeenCalled()
  })

  it("hides when the next day is fitted", () => {
    const { rerender, getByRole, queryByRole } = renderMap({ fitVersion: 1 })
    panMap()
    expect(getByRole("button")).toBeTruthy()

    rerender(
      <TrackMap
        {...twoTrips}
        colors={colors}
        trackColor="#000"
        fitVersion={2}
        onSelectPoint={jest.fn()}
        onFocusTrip={jest.fn()}
        {...frame}
      />
    )

    expect(queryByRole("button")).toBeNull()
  })

  it("sits one slot above the attribution disc in the screen's disc column", () => {
    const { getByRole } = renderMap()
    panMap()

    let disc = getByRole("button").parent as Node | null
    while (disc && disc.type !== "View") disc = disc.parent
    const style = flat(disc!.props.style)
    expect(style.position).toBe("absolute")
    expect(style.bottom).toBe(frame.controlsBottom + size.iconColumn + space.lg)
    expect(style.right).toBe(frame.controlsEnd)
  })

  it("stays away on an empty day, where there is nothing to fit", () => {
    const { queryByRole } = renderMap({ locations: [] })
    panMap()

    expect(queryByRole("button")).toBeNull()
  })

  it("passes the frame through to the map so its own discs share the column", () => {
    renderMap()

    expect(mockMapProps.mock.calls.at(-1)![0]).toMatchObject(frame)
  })
})

describe("TrackMap note overrides", () => {
  // `locations` still has the old note until the day reloads.
  it("renders a note saved this session instead of the stored one", () => {
    renderMap({
      locations: [{ ...loc(52.5, 13.4), id: 42, note: "stored" }] as any,
      noteOverrides: { 42: "saved this session" }
    })

    const [locationsPassed] = mockBuildPoints.mock.calls.at(-1)!
    expect(locationsPassed[0].note).toBe("saved this session")
  })

  /** Cleared notes are stored as undefined, so the merge has to test presence, not truthiness. */
  it("shows a note cleared this session as cleared, not as the stored text", () => {
    renderMap({
      locations: [{ ...loc(52.5, 13.4), id: 42, note: "stored" }] as any,
      noteOverrides: { 42: undefined }
    })

    const [locationsPassed] = mockBuildPoints.mock.calls.at(-1)!
    expect(locationsPassed[0].note).toBeUndefined()
  })

  it("leaves the stored note alone when nothing was edited", () => {
    renderMap({ locations: [{ ...loc(52.5, 13.4), id: 42, note: "stored" }] as any })

    const [locationsPassed] = mockBuildPoints.mock.calls.at(-1)!
    expect(locationsPassed[0].note).toBe("stored")
  })
})
