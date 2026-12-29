import React from "react"
import i18next from "i18next"
import { render, fireEvent } from "@testing-library/react-native"
import { StyleSheet } from "react-native"
import { lightColors } from "@colota/shared"
import { size, space } from "../../../../constants"
import type { Trip } from "../../../../types/global"

jest.mock("../../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

jest.mock("../../../../utils/geo", () => ({
  spokenDuration: jest.requireActual("../../../../utils/geo").spokenDuration,
  formatDistance: (m: number) => `${(m / 1000).toFixed(1)} km`,
  spokenDistance: (m: number) => `${(m / 1000).toFixed(1)} kilometres`,
  formatDuration: (s: number) => `${Math.round(s / 60)}min`,
  formatSpeed: (mps: number) => `${(mps * 3.6).toFixed(1)} km/h`,
  formatTime: (ts: number) => {
    const h = Math.floor(ts / 3600)
    const m = Math.floor((ts % 3600) / 60)
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`
  }
}))

jest.mock("lucide-react-native", () => {
  const R = require("react")
  const { Text } = require("react-native")
  return { Check: (_props: any) => R.createElement(Text, null, "Check") }
})

import { TripRow } from "../TripRow"

const START = 8 * 3600 + 12 * 60
const END = START + 6 * 60

function makeTrip(): Trip {
  return {
    index: 2,
    locations: [
      { latitude: 0, longitude: 0, timestamp: START },
      { latitude: 0.01, longitude: 0, timestamp: END }
    ],
    startTime: START,
    endTime: END,
    distance: 1700,
    locationCount: 2,
    startIndex: 5
  }
}

function renderRow(props: Partial<React.ComponentProps<typeof TripRow>> = {}) {
  return render(
    <TripRow
      trip={makeTrip()}
      selected={false}
      selecting={false}
      open={false}
      onPress={jest.fn()}
      onLongPress={jest.fn()}
      onOpenDetail={jest.fn()}
      {...props}
    />
  )
}

type Node = { parent: Node | null; props: { style?: unknown } }

/** Style of the box around the row and its button. */
const boxOf = (row: unknown) => {
  let node: Node | null = row as Node
  while (node && StyleSheet.flatten(node.props.style as any)?.marginHorizontal === undefined) node = node.parent
  return StyleSheet.flatten(node?.props.style as any) as Record<string, unknown>
}

describe("TripRow", () => {
  afterEach(() => i18next.changeLanguage("en"))

  it("names the trip in the app's language", async () => {
    await i18next.changeLanguage("hu")

    expect(renderRow().getByText(i18next.t("history.trip", { index: 2 }))).toBeTruthy()
  })

  it("names the trip and sums it up in one line, so a row reads as a legend entry and a list item", () => {
    const { getByText } = renderRow()

    expect(getByText("Trip 2")).toBeTruthy()
    expect(getByText("1.7 km · 6min · 17.0 km/h")).toBeTruthy()
  })

  it("has spoken units in its label and a hint about the map", () => {
    const { getByTestId } = renderRow()
    const row = getByTestId("trip-row-2")

    expect(row.props.accessibilityRole).toBe("button")
    expect(row.props.accessibilityLabel).toBe("Trip 2, 08:12 to 08:18, 1.7 kilometres, 6 minutes")
    expect(row.props.accessibilityHint).toBe("Shows the trip on the map")
  })

  it("puts the time range in the trailing slot with tabular figures, so rows line up down the card", () => {
    const { getByText } = renderRow()
    const time = getByText("08:12 - 08:18")

    expect(StyleSheet.flatten(time.props.style).fontVariant).toEqual(["tabular-nums"])
    expect(StyleSheet.flatten(time.props.style).color).toBe(lightColors.text)
  })

  it("leads with the trip's map colour, so the row doubles as the legend", () => {
    const { getByTestId, queryByText, UNSAFE_getAllByType } = renderRow()
    const { View } = require("react-native")

    expect(queryByText("Check")).toBeNull()
    const swatch = UNSAFE_getAllByType(View).find((v: any) => StyleSheet.flatten(v.props.style)?.width === 8)
    expect(StyleSheet.flatten(swatch?.props.style).backgroundColor).toBe(
      require("../../../../utils/trips").getTripColor(2)
    )
    expect(getByTestId("trip-row-2").props.accessibilityState.selected).toBe(false)
  })

  it("marks a selected trip with a fill and a check, never a border that comes and goes", () => {
    const { getByTestId, getByText } = renderRow({ selected: true })
    const row = getByTestId("trip-row-2")

    expect(boxOf(row).backgroundColor).toBe(lightColors.primaryContainer)
    expect(getByText("Check")).toBeTruthy()
    expect(StyleSheet.flatten(getByText("Trip 2").props.style).color).toBe(lightColors.onPrimaryContainer)
    expect(StyleSheet.flatten(getByText("08:12 - 08:18").props.style).color).toBe(lightColors.onPrimaryContainer)
    expect(row.props.accessibilityState.selected).toBe(true)
  })

  it("fires a tap and a long press separately, so the list can open a trip or start selecting", () => {
    const onPress = jest.fn()
    const onLongPress = jest.fn()
    const { getByTestId } = renderRow({ onPress, onLongPress })

    fireEvent.press(getByTestId("trip-row-2"))
    expect(onPress).toHaveBeenCalledTimes(1)
    expect(onLongPress).not.toHaveBeenCalled()

    fireEvent(getByTestId("trip-row-2"), "longPress")
    expect(onLongPress).toHaveBeenCalledTimes(1)
  })

  it("shows the Trip Detail button and the trip colour when open", () => {
    const onOpenDetail = jest.fn()
    const onPress = jest.fn()
    const { getByTestId, queryByText } = renderRow({ open: true, onOpenDetail, onPress })

    fireEvent.press(getByTestId("trip-details"))

    expect(onOpenDetail).toHaveBeenCalledTimes(1)
    expect(onPress).not.toHaveBeenCalled()
    expect(queryByText("Check")).toBeNull()
    expect(boxOf(getByTestId("trip-row-2")).backgroundColor).toBe(lightColors.primaryContainer)
    expect(getByTestId("trip-row-2").props.accessibilityState.expanded).toBe(true)
  })

  it("shows no button in a closed row", () => {
    expect(renderRow().queryByTestId("trip-details")).toBeNull()
  })

  it("has no map hint while selecting", () => {
    const { getByTestId } = renderRow({ selecting: true })

    expect(getByTestId("trip-row-2").props.accessibilityHint).toBeUndefined()
  })

  it("wraps the time under the title at a large font scale rather than clipping either", () => {
    const { getByText, UNSAFE_getAllByType } = renderRow()
    const { View } = require("react-native")

    expect(getByText("Trip 2").props.numberOfLines).toBeUndefined()
    expect(getByText("1.7 km · 6min · 17.0 km/h").props.numberOfLines).toBeUndefined()
    const titleRow = UNSAFE_getAllByType(View).find((v: any) => StyleSheet.flatten(v.props.style)?.flexWrap === "wrap")
    expect(titleRow).toBeTruthy()
    expect(StyleSheet.flatten(getByText("Trip 2").props.style).flexShrink).toBeUndefined()
  })

  it.each([false, true])("keeps the text aligned whether open or not (%s)", (open) => {
    const { getByTestId } = renderRow({ open })
    const row = StyleSheet.flatten(getByTestId("trip-row-2").props.style)

    expect((boxOf(getByTestId("trip-row-2")).marginHorizontal as number) + row.paddingHorizontal).toBe(0)
    expect(row.gap).toBe(space.lg)
    expect(row.minHeight).toBe(size.row)
  })
})
