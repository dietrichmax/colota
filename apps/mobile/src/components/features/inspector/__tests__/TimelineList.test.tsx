import React from "react"
import { render, fireEvent } from "@testing-library/react-native"
import type { LocationCoords, Trip } from "../../../../types/global"
import type { Stay, TimelineEntry } from "../../../../utils/timeline"

jest.mock("../../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

jest.mock("../../../../utils/geo", () => ({
  spokenDuration: jest.requireActual("../../../../utils/geo").spokenDuration,
  formatDistance: (m: number) => `${(m / 1000).toFixed(1)} km`,
  spokenDistance: (m: number) => `${(m / 1000).toFixed(1)} kilometres`,
  formatDuration: (s: number) => `${Math.round(s / 60)}min`,
  formatSpeed: (mps: number) => `${(mps * 3.6).toFixed(1)} km/h`,
  formatTime: (_ts: number) => "12:00"
}))

jest.mock("../../../../utils/trips", () => ({
  getTripColor: (i: number) => `#color${i}`
}))

jest.mock("lucide-react-native", () => {
  const R = require("react")
  const { Text } = require("react-native")
  return { Check: (_props: any) => R.createElement(Text, null, "Check"), EllipsisVertical: () => null }
})

import { TimelineList } from "../TimelineList"
import { Card } from "../../../ui/Card"
import { Divider } from "../../../ui/Divider"

function makeTrip(index: number): Trip {
  return {
    index,
    locations: [],
    startTime: index * 100,
    endTime: index * 100 + 60,
    distance: 1000,
    locationCount: 5,
    startIndex: (index - 1) * 5
  }
}

function makeStay(key: number, number: number, name?: string): Stay {
  const at = (timestamp: number): LocationCoords => ({ latitude: 48, longitude: 11, timestamp }) as LocationCoords
  return {
    from: at(key),
    to: at(key + 3600),
    latitude: 48,
    longitude: 11,
    key,
    number,
    place: name ? { id: "AAAAAAAAAAAAAAAAAAAAAA", name, latitude: 48, longitude: 11, radius: 50, added: 1 } : null
  }
}

// A day as the screen builds it: a stay, a trip, a stay, a trip, a stay.
function makeDay(): TimelineEntry[] {
  return [
    { kind: "stay", stay: makeStay(10, 1, "Home") },
    { kind: "trip", trip: makeTrip(1) },
    { kind: "stay", stay: makeStay(200, 2) },
    { kind: "trip", trip: makeTrip(2) },
    { kind: "stay", stay: makeStay(400, 1, "Home") }
  ]
}

function renderList(props: Partial<React.ComponentProps<typeof TimelineList>> = {}) {
  const handlers = {
    onFocusTrip: jest.fn(),
    onPickStay: jest.fn(),
    onOpenTrip: jest.fn(),
    onToggle: jest.fn(),
    onEnterSelection: jest.fn(),
    onRowLayout: jest.fn()
  }
  const utils = render(
    <TimelineList
      entries={makeDay()}
      openKey={null}
      stayActions={() => ({ onName: jest.fn() })}
      selected={new Set<number>()}
      {...handlers}
      {...props}
    />
  )
  return { ...utils, ...handlers }
}

describe("TimelineList", () => {
  it("lists the day's stays and trips in time order inside one card, seamed by inset hairlines", () => {
    const { getAllByRole, UNSAFE_getAllByType, UNSAFE_getByType } = renderList()

    const rows = getAllByRole("button")
    expect(rows.map((r) => r.props.accessibilityLabel)).toEqual([
      expect.stringMatching(/^Home,/),
      expect.stringMatching(/^Trip 1,/),
      expect.stringMatching(/^Place 2,/),
      expect.stringMatching(/^Trip 2,/),
      expect.stringMatching(/^Home,/)
    ])
    expect(UNSAFE_getByType(Card).props.rows).toBe(true)
    const dividers = UNSAFE_getAllByType(Divider)
    expect(dividers).toHaveLength(4)
    expect(dividers.every((d) => d.props.tight && d.props.inset)).toBe(true)
  })

  it("names a stay after its place, else by its number on the day, so an unnamed spot still reads apart", () => {
    const { getByTestId } = renderList()

    expect(getByTestId("stay-row-10").props.accessibilityLabel).toMatch(/^Home, 12:00 to 12:00, 1 hour/)
    expect(getByTestId("stay-row-200").props.accessibilityLabel).toMatch(/^Place 2,/)
  })

  it("picks a trip by index and a stay by key on tap", () => {
    const { getByTestId, onPickStay, onFocusTrip, onOpenTrip } = renderList()

    fireEvent.press(getByTestId("stay-row-200"))
    fireEvent.press(getByTestId("trip-row-2"))

    expect(onPickStay).toHaveBeenCalledWith(200)
    expect(onFocusTrip).toHaveBeenCalledWith(2)
    expect(onOpenTrip).not.toHaveBeenCalled()
  })

  it("opens one row and clears the pick on a second tap", () => {
    const { getByTestId, queryAllByTestId, onFocusTrip, onOpenTrip } = renderList({ openKey: "trip-2" })

    expect(getByTestId("trip-row-2").props.accessibilityState.expanded).toBe(true)
    expect(getByTestId("trip-row-1").props.accessibilityState.expanded).toBe(false)
    expect(queryAllByTestId("trip-details")).toHaveLength(1)

    fireEvent.press(getByTestId("trip-details"))
    expect(onOpenTrip).toHaveBeenCalledWith(2)
    fireEvent.press(getByTestId("trip-row-2"))
    expect(onFocusTrip).toHaveBeenCalledWith(null)
  })

  it("clears an open stay on a second tap", () => {
    const { getByTestId, onPickStay } = renderList({ openKey: "stay-200" })

    expect(getByTestId("stay-name")).toBeTruthy()
    fireEvent.press(getByTestId("stay-row-200"))

    expect(onPickStay).toHaveBeenCalledWith(null)
  })

  it("draws no divider next to the open row", () => {
    const { UNSAFE_getAllByType } = renderList({ openKey: "trip-1" })

    expect(UNSAFE_getAllByType(Divider)).toHaveLength(2)
  })

  it("reports the position of each row", () => {
    const { getByTestId, onRowLayout } = renderList()

    fireEvent(getByTestId("trip-row-1"), "layout", { nativeEvent: { layout: { y: 57, height: 64 } } })

    expect(onRowLayout).toHaveBeenCalledWith("trip-1", { top: 57, bottom: 121 })
  })

  it("turns the stays off while trips are selected, since a stay can't join a merge or a delete", () => {
    const { getByTestId, onPickStay } = renderList({ selected: new Set([1]) })

    fireEvent.press(getByTestId("stay-row-200"))

    expect(onPickStay).not.toHaveBeenCalled()
    expect(getByTestId("stay-row-200").props.accessibilityState.disabled).toBe(true)
  })

  it("starts selecting on a long press, so a row is picked without opening it", () => {
    const { getByTestId, onEnterSelection, onToggle, onFocusTrip } = renderList()

    fireEvent(getByTestId("trip-row-2"), "longPress")

    expect(onEnterSelection).toHaveBeenCalledWith(2)
    expect(onToggle).not.toHaveBeenCalled()
    expect(onFocusTrip).not.toHaveBeenCalled()
  })

  it("toggles a trip on tap while selecting, without moving the map", () => {
    const { getByTestId, onToggle, onFocusTrip, onEnterSelection } = renderList({ selected: new Set([1]) })

    fireEvent.press(getByTestId("trip-row-2"))
    fireEvent(getByTestId("trip-row-1"), "longPress")

    expect(onToggle.mock.calls).toEqual([[2], [1]])
    expect(onFocusTrip).not.toHaveBeenCalled()
    expect(onEnterSelection).not.toHaveBeenCalled()
    expect(getByTestId("trip-row-1").props.accessibilityState.selected).toBe(true)
    expect(getByTestId("trip-row-2").props.accessibilityState.selected).toBe(false)
    expect(getByTestId("trip-row-2").props.accessibilityHint).toBeUndefined()
  })
})
