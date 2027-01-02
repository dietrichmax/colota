import React, { useMemo, useState } from "react"
import { AccessibilityInfo, BackHandler } from "react-native"
import { render, fireEvent, waitFor, act } from "@testing-library/react-native"
import { DEFAULT_SETTINGS, type Settings } from "../../types/global"
import { dayKey } from "../../utils/inspectorDay"
import { space } from "../../constants"

// Every locations array the map is handed, so a test can assert the identity survives a save
const mockMapLocationsSeen: any[] = []
let mockSettings: Settings = { ...DEFAULT_SETTINGS, endpoint: "" }
let mockTracking = false
let mockFocusCount = 0
let mockPlaces: any[] | null = []
let mockStoredSheet: string | null = null

jest.mock("../../hooks/usePlaces", () => ({ usePlaces: () => mockPlaces }))

jest.mock("../../services/NativeLocationService", () => ({
  __esModule: true,
  default: {
    getSetting: jest.fn((key: string) =>
      Promise.resolve(key === "historySheet" ? mockStoredSheet : key === "unitSystem" ? "metric" : "24h")
    ),
    saveSetting: jest.fn().mockResolvedValue(undefined),
    getDaysWithData: jest.fn().mockResolvedValue([]),
    getDailyStats: jest.fn().mockResolvedValue([]),
    getLocationsByDateRange: jest.fn().mockResolvedValue([]),
    getBoundaryOverrides: jest.fn().mockResolvedValue([]),
    getGeofences: jest.fn().mockResolvedValue([]),
    addBoundaryOverrides: jest.fn().mockResolvedValue(undefined),
    deleteLocationsInRanges: jest.fn().mockResolvedValue(0),
    deleteLocationsByIds: jest.fn().mockResolvedValue(0),
    updateLocationNote: jest.fn().mockResolvedValue(undefined),
    exportTripsToFile: jest.fn().mockResolvedValue("/tmp/export"),
    shareFile: jest.fn().mockResolvedValue(true)
  }
}))

jest.mock("../../services/ColotaServerService", () => ({
  __esModule: true,
  default: {
    getStatus: jest.fn().mockResolvedValue(null),
    moveToTrash: jest.fn().mockResolvedValue(1)
  }
}))

// boundarySplits stays real - the split guard's correctness is what the split tests check
jest.mock("../../utils/trips", () => ({
  ...jest.requireActual("../../utils/trips"),
  segmentTrips: jest.fn().mockReturnValue([]),
  getTripColor: jest.fn().mockReturnValue("#3B82F6"),
  buildBoundaryOverrideMap: jest.fn().mockReturnValue(new Map()),
  gapsBetweenTrips: jest.fn().mockReturnValue([])
}))

jest.mock("../../services/modalService", () => ({
  showAlert: jest.fn(),
  showConfirm: jest.fn().mockResolvedValue(false),
  showChoice: jest.fn().mockResolvedValue(-1)
}))

jest.mock("../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors, isDark: false })
}))

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 })
}))

jest.mock("@react-navigation/native", () => ({
  useFocusEffect: (effect: () => void) => require("react").useEffect(effect, [effect, mockFocusCount])
}))

jest.mock("../../contexts/TrackingProvider", () => ({
  useTracking: () => ({ settings: mockSettings, tracking: mockTracking })
}))

jest.mock("../../utils/logger", () => ({
  logger: { error: jest.fn(), info: jest.fn(), debug: jest.fn() }
}))

jest.mock("../../components/ui/ExportFormatDialog", () => {
  const R = require("react")
  const { View } = require("react-native")
  return {
    ExportFormatDialog: (props: any) =>
      props.visible ? R.createElement(View, { testID: "ExportFormatDialog", ...props }) : null
  }
})

jest.mock("../../components", () => {
  const R = require("react")
  const { View, Text, Pressable } = require("react-native")
  const { dayKey: key } = require("../../utils/inspectorDay")
  return {
    Container: ({ children }: any) => R.createElement(View, null, children),
    HeaderAction: ({ label, hint, disabled, onPress, testID }: any) =>
      R.createElement(Pressable, {
        testID,
        onPress,
        disabled,
        accessibilityRole: "button",
        accessibilityLabel: label,
        accessibilityHint: hint,
        accessibilityState: { disabled: !!disabled }
      }),
    SpinningLoader: () => R.createElement(View, { testID: "spinner" }),
    DayHeader: (props: any) =>
      R.createElement(
        View,
        { testID: "DayHeader" },
        R.createElement(Text, { testID: "day-header-date" }, key(props.date)),
        R.createElement(Pressable, { testID: "day-previous", onPress: props.onPrevious }),
        R.createElement(Pressable, { testID: "day-title", onPress: props.onOpenPicker }),
        R.createElement(Pressable, {
          testID: "day-next",
          onPress: props.onNext,
          disabled: props.nextDisabled,
          accessibilityState: { disabled: props.nextDisabled }
        })
      ),
    DayPickerModal: (props: any) =>
      props.visible
        ? R.createElement(
            View,
            { testID: "DayPickerModal", daysWithData: props.daysWithData },
            R.createElement(Pressable, {
              testID: "picker-select",
              onPress: () => {
                props.onSelect(new Date(2026, 0, 15))
                props.onRequestClose()
              }
            })
          )
        : null,
    InspectorDock: ({ content, onLayout }: any) => {
      const children = [
        R.createElement(View, { key: "read", testID: "day-read" }),
        R.createElement(Text, { key: "kind", testID: "dock-kind" }, content.kind)
      ]
      if (content.kind === "point") {
        children.push(
          R.createElement(Text, { key: "id", testID: "point-id" }, String(content.point.id)),
          R.createElement(Text, { key: "n", testID: "point-note" }, content.note ?? ""),
          R.createElement(Text, { key: "e", testID: "point-endpoint" }, String(content.hasEndpoint)),
          R.createElement(Pressable, { key: "d", testID: "point-delete", onPress: content.onDelete }),
          R.createElement(Pressable, { key: "x", testID: "point-close", onPress: content.onClose }),
          R.createElement(Pressable, {
            key: "w",
            testID: "point-save-note",
            onPress: () => content.onSaveNote("lunch")
          })
        )
      }
      if (content.kind === "empty") {
        children.push(
          R.createElement(Text, { key: "t" }, content.title),
          R.createElement(Text, { key: "h" }, content.hint),
          content.action
            ? R.createElement(
                Pressable,
                { key: "a", testID: "dock-empty-action", onPress: content.action.onPress },
                R.createElement(Text, null, content.action.label),
                R.createElement(Text, null, content.action.sub)
              )
            : null
        )
      }
      return R.createElement(View, { testID: "InspectorDock", onLayout }, children)
    },
    TrackMap: (props: any) => {
      mockMapLocationsSeen.push(props.locations)
      return R.createElement(
        View,
        { testID: "TrackMap" },
        R.createElement(Text, { key: "o", testID: "TrackMap-overrides" }, JSON.stringify(props.noteOverrides ?? {})),
        R.createElement(Text, { key: "s", testID: "TrackMap-selected" }, String(props.selectedPointId)),
        R.createElement(Text, { key: "f", testID: "TrackMap-focused" }, String(props.focusedTripIndex)),
        R.createElement(Text, { key: "se", testID: "TrackMap-selection" }, [...props.selectedTrips]),
        R.createElement(Text, { key: "st", testID: "TrackMap-stay" }, String(props.pickedStayKey)),
        R.createElement(Text, { key: "fv", testID: "TrackMap-fit" }, String(props.fitVersion)),
        R.createElement(Text, { key: "cb", testID: "TrackMap-bottom" }, props.cameraPadding.bottom),
        R.createElement(Pressable, {
          key: "ps",
          testID: "map-pick-stay",
          onPress: () => props.onPickStay(props.stays?.[0]?.key)
        }),
        R.createElement(Pressable, {
          key: "p",
          testID: "map-select-point",
          onPress: () => props.onSelectPoint(props.locations?.[2]?.id ?? 7)
        }),
        R.createElement(Pressable, {
          key: "p0",
          testID: "map-select-first-point",
          onPress: () => props.onSelectPoint(props.locations?.[0]?.id ?? 7)
        }),
        R.createElement(Pressable, { key: "l", testID: "map-focus-line", onPress: () => props.onFocusTrip(2) }),
        R.createElement(Pressable, {
          key: "e",
          testID: "map-empty-spot",
          onPress: () => {
            props.onSelectPoint(null)
            props.onFocusTrip(null)
            props.onPickStay(null)
          }
        })
      )
    }
  }
})

// jest has no layout, so the sheet would never be ready.
jest.mock("../../hooks/useMapSheet", () => {
  const { useMapSheet } = jest.requireActual("../../hooks/useMapSheet")
  return { useMapSheet: (key: string) => ({ ...useMapSheet(key), ready: true }) }
})

jest.mock("../../components/ui/MapSheet", () => {
  const R = require("react")
  const { View, Text, Pressable } = require("react-native")
  return {
    MapSheet: ({ sheet, header, children }: any) =>
      R.createElement(
        View,
        { testID: "DaySheet" },
        R.createElement(Text, { testID: "sheet-position" }, sheet.position),
        R.createElement(Pressable, { testID: "sheet-pull-up", onPress: () => sheet.move("up") }),
        R.createElement(Pressable, { testID: "sheet-pull-down", onPress: () => sheet.move("down") }),
        header,
        R.createElement(View, { testID: "rows" }, children)
      )
  }
})

import { LocationHistoryScreen } from "../LocationInspectorScreen"
import ColotaServerService from "../../services/ColotaServerService"
import NativeLocationService from "../../services/NativeLocationService"
import { showAlert, showChoice, showConfirm } from "../../services/modalService"
import { gapsBetweenTrips, segmentTrips } from "../../utils/trips"
import { lightColors } from "@colota/shared"
import { loadDisplayPreferences } from "../../utils/geo"

beforeAll(() => loadDisplayPreferences())

const recording = { uploadedAt: 1, failure: null, httpStatus: null, held: {} }

const TODAY = new Date()
const daysAgo = (n: number) => new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() - n)

const DAY_POINTS = [
  { id: 1, latitude: 52.52, longitude: 13.405, timestamp: 1000 },
  { id: 2, latitude: 52.53, longitude: 13.405, timestamp: 1100 },
  { id: 3, latitude: 52.54, longitude: 13.405, timestamp: 1200 },
  { id: 4, latitude: 52.55, longitude: 13.405, timestamp: 1300 },
  { id: 5, latitude: 52.56, longitude: 13.405, timestamp: 1400 }
]

// Five points 100s apart: one trip, with index 2 the only point a split can apply to
const DAY_TRIP = {
  index: 1,
  locations: DAY_POINTS,
  startTime: 1000,
  endTime: 1400,
  distance: 500,
  locationCount: 5,
  startIndex: 0
}

const TRIP_1 = {
  index: 1,
  locations: DAY_POINTS.slice(0, 2),
  startTime: 1000,
  endTime: 1100,
  distance: 500,
  locationCount: 2,
  startIndex: 0
}
const TRIP_2 = {
  index: 2,
  locations: DAY_POINTS.slice(2, 4),
  startTime: 1200,
  endTime: 1300,
  distance: 700,
  locationCount: 2,
  startIndex: 2
}
const TRIP_3 = {
  index: 3,
  locations: DAY_POINTS.slice(4),
  startTime: 1400,
  endTime: 1400,
  distance: 300,
  locationCount: 1,
  startIndex: 4
}

const createProps = (params: Record<string, unknown> = {}) =>
  ({
    navigation: { navigate: jest.fn(), popTo: jest.fn(), setOptions: jest.fn(), setParams: jest.fn() },
    route: { params }
  }) as any

const lastOptions = (props: any) => props.navigation.setOptions.mock.calls.at(-1)[0]
const headerRight = (props: any) => render(lastOptions(props).headerRight())
const headerLeft = (props: any) => render(lastOptions(props).headerLeft())

/** Also renders the title the screen passes to `setOptions`. */
function Screen({ navigation, route }: any) {
  const [title, setTitle] = useState<React.ReactNode | (() => React.ReactNode)>(null)
  const withTitle = useMemo(
    () => ({
      ...navigation,
      setOptions: (options: any) => {
        navigation.setOptions(options)
        setTitle(() => options.headerTitle)
      }
    }),
    [navigation]
  )
  return (
    <>
      {typeof title === "function" && title()}
      <LocationHistoryScreen navigation={withTitle} route={route} />
    </>
  )
}

// A loaded day shows an enabled sheet or the dock.
const settled = (getByTestId: (id: any) => any) =>
  waitFor(() => {
    const read = getByTestId(/^(day-points|day-read)$/)
    expect(read.props.accessibilityState?.disabled).not.toBe(true)
  })

const rowIds = (getByTestId: (id: string) => any) =>
  require("@testing-library/react-native")
    .within(getByTestId("rows"))
    .getAllByTestId(/^(trip|stay)-row-/)
    .map((row: any) => row.props.testID)

const expectDayTitle = (props: any) => expect(typeof lastOptions(props).headerTitle).toBe("function")

const withDay = (points = DAY_POINTS, trips: any[] = [TRIP_1, TRIP_2, TRIP_3]) => {
  ;(NativeLocationService.getLocationsByDateRange as jest.Mock).mockResolvedValue(points)
  // The screen segments the track it holds, so the trips exist only while that track is in.
  ;(segmentTrips as jest.Mock).mockImplementation((track: any[]) => (track.length ? trips : []))
}

beforeEach(() => {
  jest.clearAllMocks()
  mockMapLocationsSeen.length = 0
  mockSettings = { ...DEFAULT_SETTINGS, endpoint: "" }
  mockTracking = false
  mockFocusCount = 0
  mockPlaces = []
  mockStoredSheet = null
  ;(NativeLocationService.getLocationsByDateRange as jest.Mock).mockResolvedValue([])
  ;(NativeLocationService.getDaysWithData as jest.Mock).mockResolvedValue([])
  ;(NativeLocationService.getDailyStats as jest.Mock).mockResolvedValue([])
  ;(segmentTrips as jest.Mock).mockReturnValue([])
  ;(showConfirm as jest.Mock).mockResolvedValue(false)
  ;(showChoice as jest.Mock).mockResolvedValue(-1)
})
afterEach(() => jest.restoreAllMocks())

describe("day navigation", () => {
  it("opens on the day the Summary screen asked for", async () => {
    withDay()
    const target = daysAgo(3)
    const props = createProps({ initialDate: target.getTime() })
    const { getByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)

    expect(getByTestId("day-header-date").props.children).toBe(dayKey(target))
  })

  it("opens on today with the next chevron disabled and the summary as the only header action", async () => {
    const props = createProps()
    const { getByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)

    expect(getByTestId("day-header-date").props.children).toBe(dayKey(TODAY))
    expect(getByTestId("day-next").props.accessibilityState.disabled).toBe(true)
    const header = headerRight(props)
    expect(header.getByLabelText("Location summary")).toBeTruthy()
    expect(header.queryByLabelText("Export day")).toBeNull()
  })

  it("steps to the previous and next day", async () => {
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)

    fireEvent.press(getByTestId("day-previous"))
    await settled(getByTestId)
    expect(getByTestId("day-header-date").props.children).toBe(dayKey(daysAgo(1)))
    expect(getByTestId("day-next").props.accessibilityState.disabled).toBe(false)

    fireEvent.press(getByTestId("day-next"))
    await settled(getByTestId)
    expect(getByTestId("day-header-date").props.children).toBe(dayKey(TODAY))
  })

  it("opens the calendar from the title and jumps to the picked day", async () => {
    const props = createProps()
    const { getByTestId, queryByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)
    expect(queryByTestId("DayPickerModal")).toBeNull()

    fireEvent.press(getByTestId("day-title"))
    fireEvent.press(getByTestId("picker-select"))
    await settled(getByTestId)

    expect(queryByTestId("DayPickerModal")).toBeNull()
    expect(getByTestId("day-header-date").props.children).toBe("2026-01-15")
  })

  it("keeps the old rows disabled until the next day is loaded", async () => {
    withDay()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)
    ;(NativeLocationService.getLocationsByDateRange as jest.Mock).mockReturnValue(new Promise(() => {}))

    fireEvent.press(getByTestId("day-previous"))

    fireEvent.press(getByTestId("trip-row-1"))
    expect(getByTestId("TrackMap-focused").props.children).toBe("null")
    expect(rowIds(getByTestId)).toContain("trip-row-1")
  })

  it("clears the old day while an empty day searches for the last one with data", async () => {
    withDay()
    const { getByTestId, queryByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)
    ;(NativeLocationService.getLocationsByDateRange as jest.Mock).mockResolvedValue([])
    ;(NativeLocationService.getDaysWithData as jest.Mock).mockReturnValue(new Promise(() => {}))

    await act(async () => fireEvent.press(getByTestId("day-previous")))

    expect(queryByTestId("DaySheet")).toBeNull()
    expect(queryByTestId("day-read")).toBeNull()
    expect(mockMapLocationsSeen.at(-1)).toEqual([])
  })
})

/** Calls the newest back listener first, like Android. */
const watchBack = () => {
  const listeners = new Set<(event: any) => boolean | null | undefined>()
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, listener) => {
    listeners.add(listener)
    return { remove: () => listeners.delete(listener) }
  })
  return () => {
    let taken = false
    act(() => {
      taken = [...listeners].reverse().some((listener) => listener({}))
    })
    return taken
  }
}

const position = (getByTestId: any) => getByTestId("sheet-position").props.children

describe("the sheet over the map", () => {
  const focused = (getByTestId: any) => getByTestId("TrackMap-focused").props.children
  const fit = (getByTestId: any) => Number(getByTestId("TrackMap-fit").props.children)

  it("lists the day's trips and the stays between them", async () => {
    withDay()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)

    expect(rowIds(getByTestId)).toEqual(["trip-row-1", "stay-row-1100", "trip-row-2", "stay-row-1300", "trip-row-3"])
  })

  it("shows a day without trips as one stay", async () => {
    withDay(DAY_POINTS, [])
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)

    expect(rowIds(getByTestId)).toEqual(["stay-row-1000"])
  })

  it("focuses and fits a pressed trip, and clears it on a second press", async () => {
    withDay()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)
    const before = fit(getByTestId)

    fireEvent.press(getByTestId("trip-row-2"))
    expect(focused(getByTestId)).toBe("2")
    expect(fit(getByTestId)).toBe(before + 1)

    fireEvent.press(getByTestId("trip-row-2"))
    expect(focused(getByTestId)).toBe("null")
    expect(fit(getByTestId)).toBe(before + 2)
  })

  it("opens Trip Detail with the day's trips from the open row", async () => {
    withDay()
    const props = createProps()
    const { getByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)

    fireEvent.press(getByTestId("trip-row-2"))
    expect(props.navigation.navigate).not.toHaveBeenCalled()
    fireEvent.press(getByTestId("trip-details"))

    expect(props.navigation.navigate).toHaveBeenCalledWith(
      "Trip Detail",
      expect.objectContaining({
        trip: expect.objectContaining({ index: 2 }),
        trips: [1, 2, 3].map((index) => expect.objectContaining({ index }))
      })
    )
  })

  it("goes to half when a row is pressed in the full list", async () => {
    withDay()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)

    fireEvent.press(getByTestId("sheet-pull-up"))
    fireEvent.press(getByTestId("stay-row-1300"))

    expect(position(getByTestId)).toBe("half")
  })

  it("opens to half for a trip picked on the map, but not for a tap on empty map", async () => {
    withDay()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)
    fireEvent.press(getByTestId("sheet-pull-down"))

    fireEvent.press(getByTestId("map-empty-spot"))
    expect(position(getByTestId)).toBe("down")

    fireEvent.press(getByTestId("map-focus-line"))
    expect(position(getByTestId)).toBe("half")
    expect(getByTestId("trip-row-2").props.accessibilityState.expanded).toBe(true)
  })

  it("fits a trip or stay picked on the map, but not a point or empty map", async () => {
    withDay()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)
    const before = fit(getByTestId)

    fireEvent.press(getByTestId("map-focus-line"))
    expect(fit(getByTestId)).toBe(before + 1)
    fireEvent.press(getByTestId("map-pick-stay"))
    expect(fit(getByTestId)).toBe(before + 2)

    fireEvent.press(getByTestId("map-empty-spot"))
    fireEvent.press(getByTestId("map-select-point"))
    expect(fit(getByTestId)).toBe(before + 2)
  })

  // The sheet covers half the height, which leaves 500 and 125 dp of map.
  it.each([
    [1000, 500 + space.lg + space.xxl],
    [250, 125 + space.lg + 125 / 8]
  ])("leaves room for a stay's name above the sheet at height %i", async (height, bottom) => {
    withDay()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)

    fireEvent(getByTestId("history-content"), "layout", { nativeEvent: { layout: { height } } })

    expect(getByTestId("TrackMap-bottom").props.children).toBe(bottom)
  })

  it("hides the map from screen readers while the full list covers it", async () => {
    withDay()
    const { getByTestId, queryByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)
    expect(queryByTestId("TrackMap")).toBeTruthy()

    fireEvent.press(getByTestId("sheet-pull-up"))

    expect(queryByTestId("TrackMap")).toBeNull()
  })

  it("keeps the picked trip when an edit renumbers it and clears it when it is gone", async () => {
    withDay()
    const props = createProps()
    const { getByTestId, rerender } = render(<Screen {...props} />)
    await settled(getByTestId)
    const readAgain = async (trips: any[]) => {
      withDay([...DAY_POINTS], trips)
      mockFocusCount++
      rerender(<Screen {...props} />)
      await settled(getByTestId)
    }
    fireEvent.press(getByTestId("trip-row-3"))

    await readAgain([TRIP_1, { ...TRIP_3, index: 2 }])
    expect(focused(getByTestId)).toBe("2")

    await readAgain([TRIP_1])
    await readAgain([TRIP_1, TRIP_2, TRIP_3])
    expect(focused(getByTestId)).toBe("null")
  })

  it("clears the picked trip and point when the day changes", async () => {
    withDay()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)

    fireEvent.press(getByTestId("trip-row-2"))
    fireEvent.press(getByTestId("day-previous"))
    await settled(getByTestId)
    expect(focused(getByTestId)).toBe("null")

    fireEvent.press(getByTestId("map-select-point"))
    fireEvent.press(getByTestId("day-previous"))
    await settled(getByTestId)
    expect(getByTestId("TrackMap-selected").props.children).toBe("null")
  })
})

describe("hardware back", () => {
  it.each(["map-select-point", "trip-row-2", "stay-row-1300"])(
    "clears the pick from %s, then lowers a full list, then leaves",
    async (press) => {
      withDay()
      const back = watchBack()
      const { getByTestId, queryByTestId } = render(<Screen {...createProps()} />)
      await settled(getByTestId)
      fireEvent.press(getByTestId(press))
      if (press !== "map-select-point") fireEvent.press(getByTestId("sheet-pull-up"))

      expect(back()).toBe(true)
      expect(queryByTestId("InspectorDock")).toBeNull()
      expect(queryByTestId(/^(trip-details|stay-name)$/)).toBeNull()

      fireEvent.press(getByTestId("sheet-pull-up"))
      expect(back()).toBe(true)
      expect(position(getByTestId)).toBe("half")

      expect(back()).toBe(false)
    }
  )

  // Otherwise every visit after leaving with Back would start half open.
  it("doesn't store the position when it lowers the list", async () => {
    withDay()
    const back = watchBack()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)
    fireEvent.press(getByTestId("sheet-pull-up"))

    back()

    expect((NativeLocationService.saveSetting as jest.Mock).mock.calls).toEqual([["historySheet", "up"]])
  })

  it("leaves an empty day at once, even with a stored position of up", async () => {
    mockStoredSheet = "up"
    const back = watchBack()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)

    expect(back()).toBe(false)
  })
})

describe("the points page", () => {
  it("gets the day's points with the notes saved since loading", async () => {
    withDay()
    const props = createProps({ initialDate: new Date(2026, 0, 15).getTime() })
    const { getByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)
    fireEvent.press(getByTestId("map-select-point"))
    fireEvent.press(getByTestId("point-save-note"))
    await waitFor(() => expect(getByTestId("TrackMap-overrides").props.children).toContain("lunch"))
    fireEvent.press(getByTestId("point-close"))

    fireEvent.press(getByTestId("day-points"))

    expect(props.navigation.navigate).toHaveBeenCalledWith("Points", {
      date: new Date(2026, 0, 15).getTime(),
      locations: DAY_POINTS.map((point) => (point.id === 3 ? { ...point, note: "lunch" } : point))
    })
  })

  it("leaves room for a point's card that is taller than the sheet", async () => {
    withDay()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)
    const resize = (id: string, height: number) =>
      fireEvent(getByTestId(id), "layout", { nativeEvent: { layout: { height } } })
    resize("history-content", 600)
    const halfOpen = getByTestId("TrackMap-bottom").props.children

    fireEvent.press(getByTestId("map-select-point"))
    resize("InspectorDock", 200)
    expect(getByTestId("TrackMap-bottom").props.children).toBe(halfOpen)

    resize("InspectorDock", 340)
    expect(getByTestId("TrackMap-bottom").props.children).toBeGreaterThan(space.lg + 340)
  })

  it.each(["sheet-pull-up", "sheet-pull-down"])(
    "returns the pressed point with the sheet at half, after %s",
    async (pull) => {
      withDay()
      const props = createProps()
      const { getByTestId, rerender } = render(<Screen {...props} />)
      await settled(getByTestId)
      fireEvent.press(getByTestId(pull))

      rerender(<Screen {...props} route={{ params: { pointId: 3 } }} />)

      expect(getByTestId("TrackMap-selected").props.children).toBe("3")
      expect(getByTestId("point-id").props.children).toBe("3")
      expect(props.navigation.setParams).toHaveBeenCalledWith({ pointId: undefined })

      rerender(<Screen {...props} />)
      fireEvent.press(getByTestId("point-close"))
      expect(position(getByTestId)).toBe("half")
    }
  )
})

describe("stays", () => {
  // withDay's trips leave two stays: at point 2 (1100) between trips 1 and 2, at point 4 (1300) between 2 and 3.
  const office = (latitude: number) => ({
    id: "AAAAAAAAAAAAAAAAAAAAAA",
    name: "Office",
    latitude,
    longitude: 13.405,
    radius: 100,
    added: 1_700_000_000
  })

  it("a stay pressed in the list is picked on the map and can be named", async () => {
    withDay()
    const props = createProps()
    const { getByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)
    fireEvent.press(getByTestId("trip-row-2"))

    fireEvent.press(getByTestId("stay-row-1300"))

    expect(getByTestId("TrackMap-stay").props.children).toBe("1300")
    expect(getByTestId("TrackMap-focused").props.children).toBe("null")
    fireEvent.press(getByTestId("stay-name"))
    await waitFor(() =>
      expect(props.navigation.navigate).toHaveBeenCalledWith("Place Editor", { latitude: 52.55, longitude: 13.405 })
    )

    fireEvent.press(getByTestId("stay-row-1300"))
    expect(getByTestId("TrackMap-stay").props.children).toBe("null")
  })

  it("naming a stay inside a geofence starts with the geofence's name, center and radius", async () => {
    withDay()
    ;(NativeLocationService.getGeofences as jest.Mock).mockResolvedValueOnce([
      { name: "Gym", lat: 52.5505, lon: 13.405, radius: 150 }
    ])
    const props = createProps()
    const { getByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)

    fireEvent.press(getByTestId("stay-row-1300"))
    fireEvent.press(getByTestId("stay-name"))

    await waitFor(() =>
      expect(props.navigation.navigate).toHaveBeenCalledWith("Place Editor", {
        name: "Gym",
        latitude: 52.5505,
        longitude: 13.405,
        radius: 150,
        minRadius: expect.closeTo(56, 0)
      })
    )
  })

  it("a stay at a named place offers Edit place and a different place, which sits at the stay and takes no geofence", async () => {
    withDay()
    mockPlaces = [office(52.5305)]
    const props = createProps()
    const { getByTestId, queryByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)

    fireEvent.press(getByTestId("map-pick-stay"))
    expect(queryByTestId("stay-name")).toBeNull()
    for (const [choice, params] of [
      [0, { placeId: "AAAAAAAAAAAAAAAAAAAAAA" }],
      [1, { latitude: 52.53, longitude: 13.405 }]
    ] as const) {
      ;(showChoice as jest.Mock).mockResolvedValueOnce(choice)
      fireEvent.press(getByTestId("stay-more"))
      await waitFor(() => expect(props.navigation.navigate).toHaveBeenLastCalledWith("Place Editor", params))
    }
    expect(NativeLocationService.getGeofences).not.toHaveBeenCalled()
  })

  it("leaves the different place out on the stay a place sits on, since the older place keeps a tie", async () => {
    withDay()
    mockPlaces = [office(52.53)]
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)

    fireEvent.press(getByTestId("map-pick-stay"))
    ;(showChoice as jest.Mock).mockResolvedValueOnce(1)
    await act(async () => fireEvent.press(getByTestId("stay-more")))

    const { buttons } = (showChoice as jest.Mock).mock.calls.at(-1)![0]
    expect(buttons.map(({ text }: { text: string }) => text)).toEqual(["Edit Office", "Cancel"])
  })

  it("offers no naming while the places can't be read, so a save never writes over a list it lacks", async () => {
    withDay()
    mockPlaces = null
    const { getByTestId, queryByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)

    fireEvent.press(getByTestId("map-pick-stay"))

    expect(getByTestId("stay-row-1100").props.accessibilityState.expanded).toBe(true)
    expect(queryByTestId("stay-name")).toBeNull()
    expect(queryByTestId("stay-more")).toBeNull()
  })

  it("keeps the picked stay through a refetch, so it stays picked after naming its place, until an edit takes it away", async () => {
    withDay()
    const props = createProps()
    const { getByTestId, rerender } = render(<Screen {...props} />)
    await settled(getByTestId)
    const stay = () => getByTestId("TrackMap-stay").props.children
    const refetch = async () => {
      mockFocusCount++
      rerender(<Screen {...props} />)
      await settled(getByTestId)
    }

    fireEvent.press(getByTestId("map-pick-stay"))
    withDay([...DAY_POINTS])
    await refetch()
    expect(stay()).toBe("1100")

    withDay([...DAY_POINTS], [DAY_TRIP])
    await refetch()
    withDay([...DAY_POINTS])
    await refetch()
    expect(stay()).toBe("null")
  })

  it("a point, a trip, empty map or another day clears the picked stay", async () => {
    withDay()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)
    const stay = () => getByTestId("TrackMap-stay").props.children

    for (const press of ["map-select-point", "map-focus-line", "map-empty-spot", "day-previous"]) {
      fireEvent.press(getByTestId("map-pick-stay"))
      expect(stay()).toBe("1100")
      expect(getByTestId("TrackMap-selected").props.children).toBe("null")
      fireEvent.press(getByTestId(press))
      await settled(getByTestId)
      expect(stay()).toBe("null")
    }
  })
})

describe("export", () => {
  it("offers Export day only with trips and runs the chosen format through the day naming", async () => {
    withDay()
    const props = createProps()
    const { getByTestId, queryByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)
    expect(queryByTestId("ExportFormatDialog")).toBeNull()

    fireEvent.press(headerRight(props).getByLabelText("Export day"))

    const dialog = getByTestId("ExportFormatDialog")
    expect(dialog.props.title).toBe("Export day")
    expect(dialog.props.message).toMatch(/3 trips/)
    await act(async () => dialog.props.onSelect("gpx"))

    await waitFor(() => expect(NativeLocationService.shareFile).toHaveBeenCalled())
    expect(NativeLocationService.exportTripsToFile).toHaveBeenCalledWith(
      [
        expect.objectContaining({ index: 1 }),
        expect.objectContaining({ index: 2 }),
        expect.objectContaining({ index: 3 })
      ],
      "gpx",
      expect.stringMatching(/^colota_trips_\d{4}-\d{2}-\d{2}\.gpx$/)
    )
    expect(queryByTestId("ExportFormatDialog")).toBeNull()
  })

  // Stepping, the calendar and Summary all hold a day as its local midnight, which at UTC+9:30 is the previous day in UTC.
  it("names the file after the local day shown", async () => {
    withDay()
    const props = createProps({ initialDate: new Date(2026, 9, 27).getTime() })
    const { getByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)

    fireEvent.press(headerRight(props).getByLabelText("Export day"))
    await act(async () => getByTestId("ExportFormatDialog").props.onSelect("gpx"))

    await waitFor(() => expect(NativeLocationService.shareFile).toHaveBeenCalled())
    expect((NativeLocationService.exportTripsToFile as jest.Mock).mock.calls[0][2]).toBe("colota_trips_2026-10-27.gpx")
    expect((NativeLocationService.shareFile as jest.Mock).mock.calls[0][2]).toContain("2026-10-27")
  })

  it("exports nothing when the chooser is dismissed", async () => {
    withDay()
    const props = createProps()
    const { getByTestId, queryByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)

    fireEvent.press(headerRight(props).getByLabelText("Export day"))
    await act(async () => getByTestId("ExportFormatDialog").props.onRequestClose())

    expect(queryByTestId("ExportFormatDialog")).toBeNull()
    expect(NativeLocationService.exportTripsToFile).not.toHaveBeenCalled()
  })
})

describe("selection", () => {
  const selectTrips = async (props: any, indices: number[]) => {
    const screen = render(<Screen {...props} />)
    await settled(screen.getByTestId)
    fireEvent(screen.getByTestId(`trip-row-${indices[0]}`), "longPress")
    indices.slice(1).forEach((i) => fireEvent.press(screen.getByTestId(`trip-row-${i}`)))
    return screen
  }

  it("the header becomes the contextual bar while trips are selected and the X leaves it", async () => {
    withDay()
    const props = createProps()
    const screen = await selectTrips(props, [1, 2])

    expect(lastOptions(props).headerTitle).toBe("2 selected")
    expect(lastOptions(props).headerStyle).toEqual({ backgroundColor: lightColors.card })
    expect(screen.getByTestId("trip-row-2").props.accessibilityState.selected).toBe(true)
    const bar = headerRight(props)
    expect(bar.getByLabelText("Export selected trips")).toBeTruthy()
    expect(bar.getByLabelText("Merge trips")).toBeTruthy()
    expect(bar.getByLabelText("Delete trips")).toBeTruthy()
    expect(bar.getByLabelText("More")).toBeTruthy()

    fireEvent.press(headerLeft(props).getByLabelText("Exit selection"))

    expectDayTitle(props)
    expect(lastOptions(props).headerLeft).toBeUndefined()
    expect(lastOptions(props).headerStyle).toBeUndefined()
    expect(screen.getByTestId("trip-row-2").props.accessibilityState.selected).toBe(false)
  })

  it("tapping the last selected row off exits selection", async () => {
    withDay()
    const props = createProps()
    const screen = await selectTrips(props, [1])

    fireEvent.press(screen.getByTestId("trip-row-1"))
    expectDayTitle(props)
  })

  it("hardware back leaves selection instead of the screen", async () => {
    withDay()
    const back = watchBack()
    const props = createProps()
    await selectTrips(props, [1])

    expect(back()).toBe(true)

    expectDayTitle(props)
    expect(back()).toBe(false)
  })

  it("a tap on a trip on the map adds or removes it, other taps on the map do nothing", async () => {
    withDay()
    const props = createProps()
    const screen = await selectTrips(props, [1])
    const selected = () => [...screen.getByTestId("TrackMap-selection").props.children]

    fireEvent.press(screen.getByTestId("map-focus-line"))
    expect(lastOptions(props).headerTitle).toBe("2 selected")
    expect(selected()).toEqual([1, 2])

    fireEvent.press(screen.getByTestId("map-empty-spot"))
    fireEvent.press(screen.getByTestId("map-pick-stay"))
    expect(selected()).toEqual([1, 2])
    expect(screen.getByTestId("TrackMap-stay").props.children).toBe("null")

    fireEvent.press(screen.getByTestId("map-focus-line"))
    expect(selected()).toEqual([1])
    expect(screen.getByTestId("TrackMap-focused").props.children).toBe("null")
  })

  it("clears the picked trip when a selection starts", async () => {
    withDay()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)
    fireEvent.press(getByTestId("trip-row-2"))

    fireEvent(getByTestId("trip-row-1"), "longPress")

    expect(getByTestId("TrackMap-focused").props.children).toBe("null")
    expect(getByTestId("trip-row-2").props.accessibilityState.expanded).toBe(false)
  })

  it("Merge explains itself when the selected trips do not follow each other", async () => {
    withDay()
    const props = createProps()
    await selectTrips(props, [1, 3])

    const merge = headerRight(props).getByLabelText("Merge trips")
    expect(merge.props.accessibilityHint).toBe("Select two or more trips that follow each other")
    fireEvent.press(merge)

    await waitFor(() =>
      expect(showAlert).toHaveBeenCalledWith("Merge trips", "Select two or more trips that follow each other.", "info")
    )
    expect(showConfirm).not.toHaveBeenCalled()
  })

  it("offers no Merge while one trip is selected, since there is nothing to merge it with", async () => {
    withDay()
    const props = createProps()
    await selectTrips(props, [2])

    const bar = headerRight(props)
    expect(bar.queryByLabelText("Merge trips")).toBeNull()
    expect(bar.getByLabelText("Delete trips")).toBeTruthy()
  })

  it("Merge on consecutive trips confirms, suppresses the gaps and leaves selection", async () => {
    withDay()
    const gaps = [{ before_timestamp: 1100, after_timestamp: 1200, action: 0 }]
    ;(gapsBetweenTrips as jest.Mock).mockReturnValueOnce(gaps)
    ;(showConfirm as jest.Mock).mockResolvedValueOnce(true)
    const props = createProps()
    await selectTrips(props, [1, 2])

    const merge = headerRight(props).getByLabelText("Merge trips")
    expect(merge.props.accessibilityHint).toBeUndefined()
    fireEvent.press(merge)

    await waitFor(() => expect(NativeLocationService.addBoundaryOverrides).toHaveBeenCalledWith(gaps))
    await waitFor(() => expectDayTitle(props))
  })

  it("keeps the selection when a merge fails, so the user can retry", async () => {
    withDay()
    ;(showConfirm as jest.Mock).mockResolvedValueOnce(true)
    ;(NativeLocationService.addBoundaryOverrides as jest.Mock).mockRejectedValueOnce(new Error("db"))
    const props = createProps()
    await selectTrips(props, [1, 2])

    fireEvent.press(headerRight(props).getByLabelText("Merge trips"))

    await waitFor(() => expect(showAlert).toHaveBeenCalledWith("Merge Failed", expect.any(String), "error"))
    expect(lastOptions(props).headerTitle).toBe("2 selected")
  })

  it("merges nothing when the merge confirm is dismissed", async () => {
    withDay()
    const props = createProps()
    await selectTrips(props, [1, 2])

    fireEvent.press(headerRight(props).getByLabelText("Merge trips"))

    await waitFor(() => expect(showConfirm).toHaveBeenCalled())
    expect(NativeLocationService.addBoundaryOverrides).not.toHaveBeenCalled()
    expect(lastOptions(props).headerTitle).toBe("2 selected")
  })

  it("Delete trips removes the selected ranges after a destructive confirm", async () => {
    withDay()
    ;(showConfirm as jest.Mock).mockResolvedValueOnce(true)
    const props = createProps()
    await selectTrips(props, [2, 3])

    fireEvent.press(headerRight(props).getByLabelText("Delete trips"))

    await waitFor(() =>
      expect(NativeLocationService.deleteLocationsInRanges).toHaveBeenCalledWith([
        { start: 1200, end: 1300 },
        { start: 1400, end: 1400 }
      ])
    )
    expect(showConfirm).toHaveBeenCalledWith(expect.objectContaining({ destructive: true, confirmText: "Delete" }))
    await waitFor(() => expectDayTitle(props))
  })

  it("moves the selected trips to the trash on the phone that records for a Colota Server account", async () => {
    withDay()
    ;(ColotaServerService.getStatus as jest.Mock).mockResolvedValueOnce(recording)
    ;(showConfirm as jest.Mock).mockResolvedValueOnce(true)
    const props = createProps()
    await selectTrips(props, [2, 3])

    fireEvent.press(headerRight(props).getByLabelText("Delete trips"))

    await waitFor(() =>
      expect(ColotaServerService.moveToTrash).toHaveBeenCalledWith("trip", [
        { start: 1200, end: 1300 },
        { start: 1400, end: 1400 }
      ])
    )
    expect(NativeLocationService.deleteLocationsInRanges).not.toHaveBeenCalled()
    expect(showConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Move 2 trips to the trash?",
        message: expect.stringContaining("You can restore them for 30 days"),
        confirmText: "Move to trash"
      })
    )
    await waitFor(() => expectDayTitle(props))
  })

  it("names the one trip that goes to the trash and moves nothing when dismissed", async () => {
    withDay()
    ;(ColotaServerService.getStatus as jest.Mock).mockResolvedValueOnce(recording)
    const props = createProps()
    await selectTrips(props, [3])

    fireEvent.press(headerRight(props).getByLabelText("Delete trips"))

    await waitFor(() =>
      expect(showConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Move Trip 3 to the trash?" }))
    )
    expect(ColotaServerService.moveToTrash).not.toHaveBeenCalled()
  })

  it("counts the points a trip delete removes, in the singular for one", async () => {
    withDay()
    ;(showConfirm as jest.Mock).mockResolvedValueOnce(false)
    const props = createProps()
    await selectTrips(props, [3])

    fireEvent.press(headerRight(props).getByLabelText("Delete trips"))

    await waitFor(() =>
      expect(showConfirm).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Delete Trip 3?",
          message: expect.stringMatching(/^Removes 1 location point from/)
        })
      )
    )
  })

  it("keeps the selection when a delete fails, so the user can retry", async () => {
    withDay()
    ;(showConfirm as jest.Mock).mockResolvedValueOnce(true)
    ;(NativeLocationService.deleteLocationsInRanges as jest.Mock).mockRejectedValueOnce(new Error("db"))
    const props = createProps()
    await selectTrips(props, [2, 3])

    fireEvent.press(headerRight(props).getByLabelText("Delete trips"))

    await waitFor(() => expect(showAlert).toHaveBeenCalledWith("Delete Failed", expect.any(String), "error"))
    expect(lastOptions(props).headerTitle).toBe("2 selected")
  })

  it("ignores a second tap on Delete, or a tap on Merge, while the confirm is up", async () => {
    withDay()
    let resolveConfirm: (confirmed: boolean) => void = () => {}
    ;(showConfirm as jest.Mock).mockReturnValueOnce(new Promise<boolean>((resolve) => (resolveConfirm = resolve)))
    const props = createProps()
    await selectTrips(props, [2, 3])
    const bar = headerRight(props)

    fireEvent.press(bar.getByLabelText("Delete trips"))
    fireEvent.press(bar.getByLabelText("Delete trips"))
    fireEvent.press(bar.getByLabelText("Merge trips"))
    await waitFor(() => expect(showConfirm).toHaveBeenCalledTimes(1))
    await act(async () => resolveConfirm(false))

    expect(showConfirm).toHaveBeenCalledTimes(1)
    expect(NativeLocationService.deleteLocationsInRanges).not.toHaveBeenCalled()
    expect(lastOptions(props).headerTitle).toBe("2 selected")
  })

  it("announces the count as the selection grows and its end, because the title change is silent", async () => {
    withDay()
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {})
    const props = createProps()
    await selectTrips(props, [1, 2])
    expect(announce.mock.calls.map((c) => c[0])).toEqual(["1 selected", "2 selected"])

    fireEvent.press(headerLeft(props).getByLabelText("Exit selection"))

    expect(announce).toHaveBeenLastCalledWith("Selection cleared")
    expect(announce).toHaveBeenCalledTimes(3)
    announce.mockRestore()
  })

  it("More offers Select all and Clear selection", async () => {
    withDay()
    ;(showChoice as jest.Mock).mockResolvedValueOnce(0)
    const props = createProps()
    await selectTrips(props, [1])

    fireEvent.press(headerRight(props).getByLabelText("More"))
    await waitFor(() => expect(lastOptions(props).headerTitle).toBe("3 selected"))
    expect(showChoice).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Selection",
        message: "1 of 3 trips selected",
        buttons: [{ text: "Select all" }, { text: "Clear selection" }, { text: "Cancel", style: "secondary" }]
      })
    )
    ;(showChoice as jest.Mock).mockResolvedValueOnce(1)
    fireEvent.press(headerRight(props).getByLabelText("More"))
    await waitFor(() => expectDayTitle(props))
  })

  it("Export selected trips keeps the single-trip file name", async () => {
    withDay()
    const props = createProps()
    const view = await selectTrips(props, [2])

    fireEvent.press(headerRight(props).getByLabelText("Export selected trips"))
    await act(async () => view.getByTestId("ExportFormatDialog").props.onSelect("geojson"))

    await waitFor(() =>
      expect(NativeLocationService.exportTripsToFile).toHaveBeenCalledWith(
        [expect.objectContaining({ index: 2 })],
        "geojson",
        expect.stringMatching(/^colota_trip2_\d{4}-\d{2}-\d{2}\.geojson$/)
      )
    )
  })
})

describe("empty day", () => {
  it("a past day with nothing recorded points at the last day with data", async () => {
    const shown = daysAgo(3)
    const last = daysAgo(5)
    ;(NativeLocationService.getDaysWithData as jest.Mock).mockResolvedValue([dayKey(last)])
    ;(NativeLocationService.getDailyStats as jest.Mock).mockResolvedValue([
      { day: dayKey(last), count: 40, startTime: 0, endTime: 0, distanceMeters: 12_400, tripCount: 3 }
    ])
    const props = createProps({ initialDate: shown.getTime() })
    const { getByTestId, getByText, queryByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)

    expect(getByTestId("dock-kind").props.children).toBe("empty")
    expect(getByText("Nothing recorded")).toBeTruthy()
    expect(getByText("Last day with data")).toBeTruthy()
    expect(getByText(/3 trips · 12.4 km$/)).toBeTruthy()
    expect(queryByTestId("spinner")).toBeNull()

    fireEvent.press(getByTestId("dock-empty-action"))
    await settled(getByTestId)
    expect(getByTestId("day-header-date").props.children).toBe(dayKey(last))
  })

  it("today with tracking on waits for the first fix and offers no action", async () => {
    mockTracking = true
    const { getByTestId, getByText, queryByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)

    expect(getByText("No locations yet")).toBeTruthy()
    expect(getByText("Tracking is on. The first fix lands here.")).toBeTruthy()
    expect(queryByTestId("dock-empty-action")).toBeNull()
  })

  it("today with tracking off and data on other days opens the Dashboard", async () => {
    ;(NativeLocationService.getDaysWithData as jest.Mock).mockResolvedValue([dayKey(daysAgo(2))])
    const props = createProps()
    const { getByTestId, getByText } = render(<Screen {...props} />)
    await settled(getByTestId)

    expect(getByText("No locations today")).toBeTruthy()
    fireEvent.press(getByTestId("dock-empty-action"))
    expect(props.navigation.popTo).toHaveBeenCalledWith("Dashboard")
  })

  it("a fresh install shows Nothing recorded yet and no sheet", async () => {
    const { getByTestId, getByText, queryByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)

    expect(getByText("Nothing recorded yet")).toBeTruthy()
    expect(getByText("Start tracking on the Dashboard and today's track appears here.")).toBeTruthy()
    expect(queryByTestId("DaySheet")).toBeNull()
  })

  it("hides the Share action on a day without trips", async () => {
    const props = createProps()
    const { getByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)

    expect(headerRight(props).queryByLabelText("Export day")).toBeNull()
  })
})

describe("loading", () => {
  afterEach(() => jest.useRealTimers())

  it("shows the spinner only once a fetch outlasts the delay, never the empty composition", async () => {
    jest.useFakeTimers()
    ;(NativeLocationService.getLocationsByDateRange as jest.Mock).mockReturnValue(new Promise(() => {}))
    const { getByTestId, queryByTestId, queryByText } = render(<Screen {...createProps()} />)
    await act(async () => {})

    expect(queryByTestId("spinner")).toBeNull()
    expect(queryByTestId("InspectorDock")).toBeNull()

    act(() => {
      jest.advanceTimersByTime(200)
    })

    expect(getByTestId("spinner")).toBeTruthy()
    expect(queryByTestId("InspectorDock")).toBeNull()
    expect(queryByText("Nothing recorded yet")).toBeNull()
  })

  it("clears the day and reports a failed fetch, so nothing acts on another day's data under the new date", async () => {
    withDay()
    const { getByTestId, queryByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)
    ;(NativeLocationService.getLocationsByDateRange as jest.Mock).mockRejectedValueOnce(new Error("db"))

    fireEvent.press(getByTestId("day-previous"))

    await waitFor(() => expect(showAlert).toHaveBeenCalledWith("Load Failed", expect.any(String), "error"))
    expect(getByTestId("day-header-date").props.children).toBe(dayKey(daysAgo(1)))
    expect(getByTestId("dock-kind").props.children).toBe("empty")
    expect(queryByTestId("spinner")).toBeNull()
  })
})

describe("month reads", () => {
  const MID_MONTH = new Date(2026, 0, 15).getTime()

  it("reads the day once and shares one running month read across day steps", async () => {
    withDay()
    ;(NativeLocationService.getDailyStats as jest.Mock).mockReturnValue(new Promise(() => {}))
    const { getByTestId } = render(<Screen {...createProps({ initialDate: MID_MONTH })} />)
    await settled(getByTestId)
    expect(NativeLocationService.getLocationsByDateRange).toHaveBeenCalledTimes(1)

    fireEvent.press(getByTestId("day-previous"))
    await settled(getByTestId)
    fireEvent.press(getByTestId("day-previous"))
    await settled(getByTestId)

    expect(getByTestId("day-header-date").props.children).toBe("2026-01-13")
    expect(NativeLocationService.getLocationsByDateRange).toHaveBeenCalledTimes(3)
    expect(NativeLocationService.getDailyStats).toHaveBeenCalledTimes(1)
    expect(NativeLocationService.getDaysWithData).toHaveBeenCalledTimes(1)
  })

  // The bridge wrapper answers a failed read with an empty list, so it looks like a month without data.
  it("reads a finished month again on a day change, for new points and after a failed read", async () => {
    withDay()
    const { getByTestId } = render(<Screen {...createProps({ initialDate: MID_MONTH })} />)
    await settled(getByTestId)
    ;(NativeLocationService.getDaysWithData as jest.Mock).mockResolvedValue(["2026-01-14"])

    fireEvent.press(getByTestId("day-previous"))
    await settled(getByTestId)
    fireEvent.press(getByTestId("day-title"))

    expect(getByTestId("DayPickerModal").props.daysWithData).toEqual(new Set(["2026-01-14"]))
  })

  it("keeps the shown month in the calendar when another month's read finishes later", async () => {
    withDay()
    let finishJanuary: (days: string[]) => void = () => {}
    ;(NativeLocationService.getDaysWithData as jest.Mock).mockImplementation((start: number) =>
      new Date(start * 1000).getMonth() === 0
        ? new Promise((resolve) => (finishJanuary = resolve))
        : Promise.resolve(["2026-02-01"])
    )
    const props = createProps({ initialDate: new Date(2026, 1, 1).getTime() })
    const { getByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)

    fireEvent.press(getByTestId("day-previous"))
    await settled(getByTestId)
    fireEvent.press(getByTestId("day-next"))
    await settled(getByTestId)
    await act(async () => finishJanuary(["2026-01-31"]))
    fireEvent.press(getByTestId("day-title"))

    expect(getByTestId("DayPickerModal").props.daysWithData).toEqual(new Set(["2026-02-01"]))
  })

  it("does not reuse a read from before a return to the screen, because another screen may have edited", async () => {
    withDay()
    ;(NativeLocationService.getDailyStats as jest.Mock).mockReturnValue(new Promise(() => {}))
    const props = createProps({ initialDate: MID_MONTH })
    const { getByTestId, rerender } = render(<Screen {...props} />)
    await settled(getByTestId)

    mockFocusCount++
    rerender(<Screen {...props} />)
    await settled(getByTestId)

    expect(NativeLocationService.getDailyStats).toHaveBeenCalledTimes(2)
  })

  it("does not reuse or keep a read from before a delete", async () => {
    withDay()
    ;(showConfirm as jest.Mock).mockResolvedValue(true)
    let finishOld: (days: string[]) => void = () => {}
    ;(NativeLocationService.getDaysWithData as jest.Mock)
      .mockReturnValueOnce(new Promise((resolve) => (finishOld = resolve)))
      .mockResolvedValue(["2026-01-14"])
    const props = createProps({ initialDate: MID_MONTH })
    const { getByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)

    fireEvent.press(getByTestId("map-select-point"))
    fireEvent.press(getByTestId("point-delete"))
    await waitFor(() => expect(NativeLocationService.getDaysWithData).toHaveBeenCalledTimes(2))
    await settled(getByTestId)
    await act(async () => finishOld(["2026-01-15"]))
    fireEvent.press(getByTestId("day-title"))

    expect(getByTestId("DayPickerModal").props.daysWithData).toEqual(new Set(["2026-01-14"]))
  })
})

describe("point card", () => {
  it("deletes the point after confirming and shows the sheet again", async () => {
    withDay()
    ;(showConfirm as jest.Mock).mockResolvedValueOnce(true)
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)

    fireEvent.press(getByTestId("map-select-point"))
    withDay(DAY_POINTS.filter((point) => point.id !== 3))
    fireEvent.press(getByTestId("point-delete"))

    await waitFor(() => expect(NativeLocationService.deleteLocationsByIds).toHaveBeenCalledWith([3]))
    await waitFor(() => expect(getByTestId("DaySheet")).toBeTruthy())
  })

  it("moves a point to the trash by its second on the phone that records for a Colota Server account", async () => {
    withDay()
    ;(ColotaServerService.getStatus as jest.Mock).mockResolvedValueOnce(recording)
    ;(showConfirm as jest.Mock).mockResolvedValueOnce(true)
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)

    fireEvent.press(getByTestId("map-select-point"))
    withDay(DAY_POINTS.filter((point) => point.id !== 3))
    fireEvent.press(getByTestId("point-delete"))

    await waitFor(() =>
      expect(ColotaServerService.moveToTrash).toHaveBeenCalledWith("point", [{ start: 1200, end: 1200 }])
    )
    expect(NativeLocationService.deleteLocationsByIds).not.toHaveBeenCalled()
    expect(showConfirm).toHaveBeenCalledWith(expect.objectContaining({ confirmText: "Move to trash" }))
    await waitFor(() => expect(getByTestId("DaySheet")).toBeTruthy())
  })

  it("asks once when Delete is tapped twice on a point", async () => {
    withDay()
    let resolveConfirm: (confirmed: boolean) => void = () => {}
    ;(showConfirm as jest.Mock).mockReturnValueOnce(new Promise<boolean>((resolve) => (resolveConfirm = resolve)))
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)
    fireEvent.press(getByTestId("map-select-point"))

    fireEvent.press(getByTestId("point-delete"))
    fireEvent.press(getByTestId("point-delete"))
    await waitFor(() => expect(showConfirm).toHaveBeenCalled())
    await act(async () => resolveConfirm(false))

    expect(showConfirm).toHaveBeenCalledTimes(1)
  })

  it("stays on the day picked while a delete is being saved, instead of drawing the old day under its date", async () => {
    withDay()
    ;(showConfirm as jest.Mock).mockResolvedValueOnce(true)
    let saved: () => void = () => {}
    ;(NativeLocationService.deleteLocationsByIds as jest.Mock).mockReturnValueOnce(
      new Promise<void>((resolve) => (saved = resolve))
    )
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)
    fireEvent.press(getByTestId("map-select-point"))
    fireEvent.press(getByTestId("point-delete"))
    await waitFor(() => expect(NativeLocationService.deleteLocationsByIds).toHaveBeenCalled())

    fireEvent.press(getByTestId("day-previous"))
    await settled(getByTestId)
    const read = NativeLocationService.getLocationsByDateRange as jest.Mock
    const reads = read.mock.calls.length
    await act(async () => saved())

    expect(getByTestId("day-header-date").props.children).toBe(dayKey(daysAgo(1)))
    expect(read).toHaveBeenCalledTimes(reads)
  })

  it("deletes nothing when the confirm is dismissed and keeps the card open", async () => {
    withDay()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)

    fireEvent.press(getByTestId("map-select-point"))
    fireEvent.press(getByTestId("point-delete"))

    await waitFor(() => expect(showConfirm).toHaveBeenCalled())
    expect(NativeLocationService.deleteLocationsByIds).not.toHaveBeenCalled()
    expect(getByTestId("dock-kind").props.children).toBe("point")
  })

  it("closing the card shows the sheet again", async () => {
    withDay()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)

    fireEvent.press(getByTestId("map-select-point"))
    fireEvent.press(getByTestId("point-close"))

    expect(getByTestId("DaySheet")).toBeTruthy()
    expect(getByTestId("TrackMap-selected").props.children).toBe("null")
  })
})

describe("notes saved on the map", () => {
  it("shows the saved note in the card and hands it to the map without a new locations array", async () => {
    withDay()
    const { getByTestId } = render(<Screen {...createProps()} />)
    await settled(getByTestId)
    fireEvent.press(getByTestId("map-select-point"))
    const before = mockMapLocationsSeen[mockMapLocationsSeen.length - 1]

    fireEvent.press(getByTestId("point-save-note"))

    await waitFor(() => expect(NativeLocationService.updateLocationNote).toHaveBeenCalledWith(3, "lunch"))
    await waitFor(() => expect(getByTestId("TrackMap-overrides").props.children).toContain("lunch"))
    expect(getByTestId("point-note").props.children).toBe("lunch")
    expect(getByTestId("dock-kind").props.children).toBe("point")
    expect(mockMapLocationsSeen[mockMapLocationsSeen.length - 1]).toBe(before)
  })

  it("hands Trip Detail the notes saved this session", async () => {
    withDay(DAY_POINTS, [DAY_TRIP])
    const props = createProps()
    const { getByTestId } = render(<Screen {...props} />)
    await settled(getByTestId)

    fireEvent.press(getByTestId("map-select-point"))
    fireEvent.press(getByTestId("point-save-note"))
    await waitFor(() => expect(getByTestId("TrackMap-overrides").props.children).toContain("lunch"))
    fireEvent.press(getByTestId("point-close"))
    fireEvent.press(getByTestId("trip-row-1"))
    fireEvent.press(getByTestId("trip-details"))

    expect(props.navigation.navigate).toHaveBeenCalledWith(
      "Trip Detail",
      expect.objectContaining({
        trip: expect.objectContaining({
          locations: expect.arrayContaining([expect.objectContaining({ id: 3, note: "lunch" })])
        }),
        trips: expect.arrayContaining([
          expect.objectContaining({
            locations: expect.arrayContaining([expect.objectContaining({ id: 3, note: "lunch" })])
          })
        ])
      })
    )
  })
})
