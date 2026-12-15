import React from "react"
import { render, fireEvent } from "@testing-library/react-native"
import { ScrollView, StyleSheet } from "react-native"
import { CirclePause } from "lucide-react-native"
import { darkColors, lightColors } from "@colota/shared"
import { space } from "../../../../constants"
import type { LocationCoords, Trip } from "../../../../types/global"
import type { Stay, TimelineEntry } from "../../../../utils/timeline"
import { Card } from "../../../ui/Card"
import { Divider } from "../../../ui/Divider"
import { InspectorDock, type DockContent } from "../InspectorDock"
import { TripRow } from "../TripRow"

let mockFontScale = 1
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 400, height: 800, scale: 2, fontScale: mockFontScale })
}))

let mockDark = false
jest.mock("../../../../hooks/useTheme", () => ({
  useTheme: () => {
    const shared = require("@colota/shared")
    return { colors: mockDark ? shared.darkColors : shared.lightColors, isDark: mockDark }
  }
}))

jest.mock("../../../../utils/geo", () => ({
  spokenDuration: jest.requireActual("../../../../utils/geo").spokenDuration,
  metersToInput: (m: number) => m,
  shortDistanceUnit: () => "m",
  formatDistance: (m: number) => `${(m / 1000).toFixed(1)} km`,
  spokenDistance: (m: number) => `${(m / 1000).toFixed(1)} kilometres`,
  formatDuration: (s: number) => `${Math.round(s / 60)}min`,
  formatSpeed: (mps: number) => `${(mps * 3.6).toFixed(1)} km/h`,
  formatTime: (ts: number, seconds?: boolean) => {
    const h = Math.floor(ts / 3600)
    const m = Math.floor((ts % 3600) / 60)
    const pad = (n: number) => String(n).padStart(2, "0")
    return seconds ? `${pad(h)}:${pad(m)}:${pad(ts % 60)}` : `${pad(h)}:${pad(m)}`
  }
}))

function makeTrip(index: number, startHour: number): Trip {
  const start = startHour * 3600
  const end = start + 6 * 60
  return {
    index,
    locations: [
      { latitude: 0, longitude: 0, timestamp: start, speed: 5 },
      { latitude: 0.01, longitude: 0, timestamp: end, speed: 5 }
    ],
    startTime: start,
    endTime: end,
    distance: 1100,
    locationCount: 2,
    startIndex: 0
  }
}

const trips = [makeTrip(1, 8), makeTrip(2, 12), makeTrip(3, 17)]

const point = (timestamp: number) => ({ latitude: 0, longitude: 0, timestamp }) as LocationCoords
const HOME = { id: "AAAAAAAAAAAAAAAAAAAAAA", name: "Home", latitude: 0, longitude: 0, radius: 50, added: 1 }
const stay = (place: typeof HOME | null): Stay => ({
  from: point(8 * 3600),
  to: point(9.5 * 3600),
  latitude: 0,
  longitude: 0,
  key: 8 * 3600,
  number: 2,
  place
})

const tripEntries = (list: Trip[]): TimelineEntry[] => list.map((trip) => ({ kind: "trip", trip }))

function legend(entries: TimelineEntry[], props: Partial<Extract<DockContent, { kind: "legend" }>> = {}): DockContent {
  return {
    kind: "legend",
    entries,
    focusedTripIndex: null,
    onFocusTrip: jest.fn(),
    pickedStay: null,
    onPickStay: jest.fn(),
    ...props
  }
}

function renderDock(content: DockContent, props: Partial<React.ComponentProps<typeof InspectorDock>> = {}) {
  return render(<InspectorDock content={content} left={16} right={16} maxHeight={400} {...props} />)
}

describe("InspectorDock", () => {
  it("summarises the day over one chip per trip, so ten trips take no more of the map than one", () => {
    const many = Array.from({ length: 10 }, (_, i) => makeTrip(i + 1, 7 + i))
    const { getByTestId, UNSAFE_queryAllByType } = renderDock(legend(tripEntries(many)))

    expect(getByTestId("dock-legend").props.accessibilityLabel).toBe("10 trips, 07:00 - 16:06 · 11.0 km")
    expect(UNSAFE_queryAllByType(TripRow)).toHaveLength(0)
    expect(getByTestId("dock-trip-strip").props.horizontal).toBe(true)
    for (let i = 1; i <= 10; i++) expect(getByTestId(`dock-trip-${i}`)).toBeTruthy()
  })

  it("focuses a trip from its chip and shows that trip's row in place of the summary until it is tapped off", () => {
    const onFocusTrip = jest.fn()
    const { getByTestId, queryByTestId, rerender } = renderDock(legend(tripEntries(trips), { onFocusTrip }))

    fireEvent.press(getByTestId("dock-trip-2"))
    expect(onFocusTrip).toHaveBeenLastCalledWith(2)
    expect(getByTestId("dock-trip-2").props.accessibilityState.selected).toBe(false)

    rerender(
      <InspectorDock
        content={legend(tripEntries(trips), { focusedTripIndex: 2, onFocusTrip })}
        left={16}
        right={16}
        maxHeight={400}
      />
    )
    expect(getByTestId("dock-trip-2").props.accessibilityState.selected).toBe(true)
    expect(getByTestId("dock-trip-1").props.accessibilityState.selected).toBe(false)
    expect(queryByTestId("dock-legend")).toBeNull()
    expect(getByTestId("dock-focused-trip").props.accessibilityState.selected).toBe(true)
    expect(getByTestId("dock-focused-trip").props.accessibilityHint).toBeUndefined()
    expect(StyleSheet.flatten(getByTestId("dock-focused-trip").props.style).backgroundColor).toBeUndefined()

    fireEvent.press(getByTestId("dock-trip-2"))
    expect(onFocusTrip).toHaveBeenLastCalledWith(null)
    fireEvent.press(getByTestId("dock-focused-trip"))
    expect(onFocusTrip).toHaveBeenLastCalledWith(null)
  })

  describe("the strip's chips", () => {
    const flat = (el: { props: { style?: unknown } }) => StyleSheet.flatten(el.props.style as never)
    const entries: TimelineEntry[] = [
      { kind: "trip", trip: trips[0] },
      { kind: "stay", stay: stay(null) },
      { kind: "trip", trip: trips[1] }
    ]

    afterEach(() => {
      mockDark = false
    })

    it("sit one step back from the dock: the tint in light and the page in dark, where the dock is the tint", () => {
      expect(flat(renderDock(legend(entries)).getByTestId("dock-trip-1")).backgroundColor).toBe(lightColors.well)

      mockDark = true
      expect(flat(renderDock(legend(entries)).getByTestId("dock-trip-1")).backgroundColor).toBe(darkColors.background)
    })

    it("mark the chosen one with the selection fill and a check in place of its mark, labels at 400 either way", () => {
      const { getByTestId } = renderDock(legend(entries, { focusedTripIndex: 2 }))
      const chosen = getByTestId("dock-trip-2")
      const rest = getByTestId("dock-trip-1")

      expect(flat(chosen).backgroundColor).toBe(lightColors.primaryContainer)
      expect(flat(chosen).borderWidth).toBeUndefined()
      expect(chosen.findByProps({ testID: "icon-Check" }).props.color).toBe(lightColors.onPrimaryContainer)
      expect(flat(chosen.findByProps({ children: "12:00" })).color).toBe(lightColors.onPrimaryContainer)
      expect(flat(chosen.findByProps({ children: "12:00" })).fontFamily).toBe("Inter-Regular")
      expect(flat(rest.findByProps({ children: "08:00" })).fontFamily).toBe("Inter-Regular")
      expect(rest.findAllByProps({ testID: "icon-Check" })).toHaveLength(0)
    })

    it("draw a stay's ring at 2 in secondary ink with its number at 600, quieter than the check beside it", () => {
      const { getByTestId } = renderDock(legend(entries))
      const number = getByTestId(`dock-stay-${8 * 3600}`).findByProps({ children: 2 })
      const ring = flat(number.parent!)

      expect(ring.borderWidth).toBe(2)
      expect(ring.borderColor).toBe(lightColors.textSecondary)
      expect(flat(number).fontFamily).toBe("Inter-SemiBold")
      expect(flat(number).color).toBe(lightColors.text)
    })
  })

  describe("the stays between trips", () => {
    const between: Stay = { ...stay(null), from: point(8 * 3600 + 6 * 60), key: 8 * 3600 + 6 * 60 }
    const entries: TimelineEntry[] = [
      { kind: "trip", trip: trips[0] },
      { kind: "stay", stay: between },
      { kind: "trip", trip: trips[1] }
    ]

    it("sit in the strip in time order, each as its ring and start time", () => {
      const { getByTestId } = renderDock(legend(entries))

      const chips = getByTestId("dock-trip-strip").findAll(
        (node) => typeof node.props.testID === "string" && /^dock-(trip|stay)-\d+$/.test(node.props.testID),
        { deep: false }
      )
      expect(chips.map((chip) => chip.props.testID)).toEqual(["dock-trip-1", "dock-stay-29160", "dock-trip-2"])
      expect(getByTestId("dock-stay-29160").props.accessibilityLabel).toBe("Place 2, 08:06 to 09:30, 1 hour 24 minutes")
      expect(getByTestId("dock-legend").props.accessibilityLabel).toBe("2 trips, 08:00 - 12:06 · 2.2 km")
    })

    it("picks a stay from its chip and shows its card over the strip until the chip is tapped again", () => {
      const onPickStay = jest.fn()
      const onName = jest.fn()
      const { getByTestId, queryByTestId, rerender } = renderDock(legend(entries, { onPickStay }))

      fireEvent.press(getByTestId("dock-stay-29160"))
      expect(onPickStay).toHaveBeenLastCalledWith(29160)

      rerender(
        <InspectorDock
          content={legend(entries, { onPickStay, pickedStay: { stay: between, onClose: jest.fn(), onName } })}
          left={16}
          right={16}
          maxHeight={400}
        />
      )
      expect(getByTestId("dock-stay-29160").props.accessibilityState.selected).toBe(true)
      expect(queryByTestId("dock-legend")).toBeNull()
      expect(getByTestId("stay-title").props.children).toBe("Place 2")
      fireEvent.press(getByTestId("stay-name"))
      expect(onName).toHaveBeenCalled()
      expect(getByTestId("dock-trip-strip")).toBeTruthy()

      fireEvent.press(getByTestId("dock-stay-29160"))
      expect(onPickStay).toHaveBeenLastCalledWith(null)
    })

    it("grow their ring with the text size, so a place number stays inside it at 200 %", () => {
      mockFontScale = 2
      try {
        const { getByTestId } = renderDock(legend(entries))
        const ring = getByTestId("dock-stay-29160").findByProps({ children: 2 }).parent!
        const style = StyleSheet.flatten(ring.props.style)
        expect(style.width).toBe(40)
        expect(style.height).toBe(40)
      } finally {
        mockFontScale = 1
      }
    })
  })

  it("names a day of points that formed no trip, with their count and span", () => {
    const { getByLabelText, getByTestId } = renderDock({
      kind: "points",
      count: 42,
      startTime: 8 * 3600 + 12 * 60,
      endTime: 18 * 3600 + 40 * 60
    })

    expect(getByLabelText("No trips, 42 points · 08:12 - 18:40")).toBeTruthy()
    expect(getByTestId("icon-MapPin").props.color).toBe(lightColors.textSecondary)
  })

  it("holds the point card once a point is chosen, in place of the legend", () => {
    const onClose = jest.fn()
    const { getByTestId, queryByText, getByLabelText } = renderDock({
      kind: "point",
      point: { latitude: 0, longitude: 0, timestamp: 8 * 3600, accuracy: 8 },
      note: undefined,
      hasEndpoint: false,
      onSplit: jest.fn(),
      onDelete: jest.fn(),
      onClose,
      onSaveNote: jest.fn()
    })

    expect(getByTestId("point-card")).toBeTruthy()
    expect(queryByText("Trip 1")).toBeNull()
    fireEvent.press(getByLabelText("Close"))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("states an empty day over the tiles and offers its next step as a row", () => {
    const onPress = jest.fn()
    const { getByLabelText, getByTestId, UNSAFE_getAllByType } = renderDock({
      kind: "empty",
      title: "No locations today",
      hint: "Tracking is off.",
      action: { icon: CirclePause, label: "Open Dashboard", sub: "Tracking is off", onPress }
    })

    expect(getByLabelText("No locations today, Tracking is off.")).toBeTruthy()
    expect(getByTestId("icon-MapPinOff").props.color).toBe(lightColors.textSecondary)
    expect(UNSAFE_getAllByType(Divider)).toHaveLength(1)
    expect(getByTestId("icon-CirclePause")).toBeTruthy()
    fireEvent.press(getByLabelText("Open Dashboard, Tracking is off"))
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it("shows the empty line alone when the day has no next step", () => {
    const { getByLabelText, queryByTestId, UNSAFE_queryAllByType } = renderDock({
      kind: "empty",
      title: "No locations yet",
      hint: "Tracking is on. The first fix lands here."
    })

    expect(getByLabelText("No locations yet, Tracking is on. The first fix lands here.")).toBeTruthy()
    expect(queryByTestId("dock-empty-action")).toBeNull()
    expect(UNSAFE_queryAllByType(Divider)).toHaveLength(0)
  })

  it("docks over the map's bottom edge on the elevated row surface and reports its height", () => {
    const onLayout = jest.fn()
    const { getByTestId, UNSAFE_getByType } = renderDock(
      { kind: "points", count: 1, startTime: 0, endTime: 60 },
      { left: 20, right: 24, maxHeight: 320, onLayout }
    )

    const dock = StyleSheet.flatten(getByTestId("inspector-dock").props.style)
    expect(dock.position).toBe("absolute")
    expect(dock.bottom).toBe(space.lg)
    expect(dock.left).toBe(20)
    expect(dock.right).toBe(24)
    fireEvent(getByTestId("inspector-dock"), "layout", { nativeEvent: { layout: { height: 120 } } })
    expect(onLayout).toHaveBeenCalledTimes(1)

    expect(UNSAFE_getByType(Card).props.variant).toBe("elevated")
    expect(UNSAFE_getByType(Card).props.rows).toBe(true)
    const scroll = UNSAFE_getByType(ScrollView)
    expect(StyleSheet.flatten(scroll.props.style).maxHeight).toBe(320)
    expect(StyleSheet.flatten(scroll.props.style).marginHorizontal).toBe(-space.lg)
    expect(StyleSheet.flatten(scroll.props.contentContainerStyle).paddingHorizontal).toBe(space.lg)
  })

  describe("a picked stay", () => {
    it("shows its number's name, its times and Name this place for a spot without one", () => {
      const onName = jest.fn()
      const { getByTestId, getByText, queryByTestId } = renderDock({
        kind: "stay",
        stay: stay(null),
        onClose: jest.fn(),
        onName
      })

      expect(getByTestId("stay-title").props.children).toBe("Place 2")
      expect(getByText("08:00 - 09:30 · 90min")).toBeTruthy()
      fireEvent.press(getByTestId("stay-name"))
      expect(onName).toHaveBeenCalled()
      expect(queryByTestId("stay-rename")).toBeNull()
    })

    it("offers Rename and New place here at a named place, under its name", () => {
      const onRename = jest.fn()
      const onNewPlace = jest.fn()
      const { getByTestId } = renderDock({ kind: "stay", stay: stay(HOME), onClose: jest.fn(), onRename, onNewPlace })

      expect(getByTestId("stay-title").props.children).toBe("Home")
      fireEvent.press(getByTestId("stay-rename"))
      fireEvent.press(getByTestId("stay-new-place"))
      expect(onRename).toHaveBeenCalled()
      expect(onNewPlace).toHaveBeenCalled()
    })

    it("shows no action row while nothing may be named, and closes on X", () => {
      const onClose = jest.fn()
      const { getByTestId, UNSAFE_queryAllByType } = renderDock({ kind: "stay", stay: stay(null), onClose })

      expect(UNSAFE_queryAllByType(Divider)).toHaveLength(0)
      fireEvent.press(getByTestId("stay-close"))
      expect(onClose).toHaveBeenCalled()
    })
  })
})
