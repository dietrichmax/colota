import React from "react"
import { StyleSheet, View } from "react-native"
import { render, fireEvent } from "@testing-library/react-native"
import { lightColors } from "@colota/shared"
import { Toggle } from "../Toggle"

jest.mock("../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

describe("Toggle", () => {
  it.each([true, false])("encloses the thumb inside the track when checked is %s", (value) => {
    const { getByRole } = render(<Toggle value={value} onValueChange={jest.fn()} accessibilityLabel="Offline mode" />)
    const control = getByRole("switch", { name: "Offline mode", checked: value })
    const target = StyleSheet.flatten(control.props.style)
    const [track, slot, thumb] = control.findAllByType(View).map((view) => StyleSheet.flatten(view.props.style))
    expect(target.width).toBeGreaterThanOrEqual(48)
    expect(target.height).toBeGreaterThanOrEqual(48)
    expect(track).toMatchObject({
      alignItems: value ? "flex-end" : "flex-start",
      backgroundColor: value ? lightColors.primary : lightColors.card,
      borderColor: value ? lightColors.primary : lightColors.border
    })
    expect(slot).toMatchObject({ height: "100%", aspectRatio: 1, alignItems: "center", justifyContent: "center" })
    expect(thumb).toMatchObject({
      width: value ? 24 : 16,
      aspectRatio: 1,
      backgroundColor: value ? lightColors.textOnPrimary : lightColors.textSecondary
    })
    expect(track.height - 2 * track.borderWidth - thumb.width).toBeGreaterThanOrEqual(4)
  })

  it.each([true, false])("requests the opposite of %s only when enabled", (value) => {
    const onValueChange = jest.fn()
    const props = { value, onValueChange, accessibilityLabel: "Offline mode", testID: "toggle" }
    const { getByTestId, rerender } = render(<Toggle {...props} disabled />)
    expect(getByTestId("toggle")).toBeDisabled()
    fireEvent.press(getByTestId("toggle"))
    expect(onValueChange).not.toHaveBeenCalled()

    rerender(<Toggle {...props} />)
    fireEvent.press(getByTestId("toggle"))
    expect(onValueChange).toHaveBeenCalledTimes(1)
    expect(onValueChange).toHaveBeenCalledWith(!value)
  })

  it("draws the press ripple in front, because the track's own fill would hide one drawn behind it", () => {
    const { getByRole } = render(<Toggle value onValueChange={jest.fn()} accessibilityLabel="Offline mode" />)
    let node: any = getByRole("switch")
    while (node && node.props.android_ripple === undefined) node = node.parent
    expect(node?.props.android_ripple).toMatchObject({ foreground: true })
  })
})
