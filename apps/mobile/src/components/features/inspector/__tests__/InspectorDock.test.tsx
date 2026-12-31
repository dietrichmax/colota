import React from "react"
import { render, fireEvent } from "@testing-library/react-native"
import { ScrollView, StyleSheet } from "react-native"
import { CirclePause } from "lucide-react-native"
import { lightColors } from "@colota/shared"
import { space } from "../../../../constants"
import { Card } from "../../../ui/Card"
import { Divider } from "../../../ui/Divider"
import { InspectorDock, type DockContent } from "../InspectorDock"

jest.mock("../../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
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

function renderDock(content: DockContent, props: Partial<React.ComponentProps<typeof InspectorDock>> = {}) {
  return render(<InspectorDock content={content} left={16} right={16} maxHeight={400} {...props} />)
}

describe("InspectorDock", () => {
  it("shows the selected point's card with a close button", () => {
    const onClose = jest.fn()
    const { getByTestId, getByLabelText } = renderDock({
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
      { kind: "empty", title: "No locations yet", hint: "Tracking is on." },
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
})
