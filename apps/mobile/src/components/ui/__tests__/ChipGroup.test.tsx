import React from "react"
import { render } from "@testing-library/react-native"
import { StyleSheet } from "react-native"
import { size } from "../../../constants"
import { lightColors } from "@colota/shared"

jest.mock("../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

import { ChipGroup } from "../ChipGroup"

const OPTIONS = [
  { value: "a", label: "None", testID: "chip-a" },
  { value: "b", label: "Basic auth", testID: "chip-b" }
] as const

describe("ChipGroup", () => {
  it("fills the selected chip and recesses the rest, so neither carries a stroke", () => {
    const { getByTestId } = render(<ChipGroup options={OPTIONS} selected="b" onSelect={jest.fn()} />)

    const flat = (el: any) => Object.assign({}, ...[el.props.style].flat(Infinity).filter(Boolean))
    expect(flat(getByTestId("chip-b")).backgroundColor).toBe(lightColors.primaryContainer)
    expect(flat(getByTestId("chip-a")).backgroundColor).toBe(lightColors.well)
    expect(flat(getByTestId("chip-a")).borderWidth).toBeUndefined()
  })

  it("recolours a disabled chip instead of fading the whole thing", () => {
    const { getByTestId, getByText } = render(
      <ChipGroup options={OPTIONS} selected="b" onSelect={jest.fn()} disabled={new Set(["a"] as const)} />
    )

    const flat = (el: any) => Object.assign({}, ...[el.props.style].flat(Infinity).filter(Boolean))
    expect(flat(getByTestId("chip-a")).opacity).toBeUndefined()
    expect(flat(getByTestId("chip-a")).backgroundColor).toBe(lightColors.well)
    expect(flat(getByText("None")).color).toBe(lightColors.textDisabled)
  })

  it("marks selection with a check and a state, not colour alone", () => {
    // Colour-only selection fails a colour-blind user and is an Accessibility Scanner finding.
    const { getByTestId } = render(<ChipGroup options={OPTIONS} selected="b" onSelect={jest.fn()} />)

    expect(getByTestId("chip-b").props.accessibilityState.checked).toBe(true)
    expect(getByTestId("chip-a").props.accessibilityState.checked).toBe(false)
    expect(getByTestId("chip-b").findByProps({ testID: "icon-Check" }).props.color).toBe(lightColors.onPrimaryContainer)
    expect(getByTestId("chip-a").findAllByProps({ testID: "icon-Check" })).toHaveLength(0)
  })

  it("sets every label at 400, chosen or not, so the check and the fill carry the choice and the row does not reflow", () => {
    const { getByText } = render(<ChipGroup options={OPTIONS} selected="b" onSelect={jest.fn()} />)

    const chosen = StyleSheet.flatten(getByText("Basic auth").props.style)
    expect(chosen.fontFamily).toBe("Inter-Regular")
    expect(chosen.color).toBe(lightColors.onPrimaryContainer)
    expect(StyleSheet.flatten(getByText("None").props.style).fontFamily).toBe("Inter-Regular")
  })

  it("clears the 48 touch target with its slop, which the chip alone does not", () => {
    const { getByTestId } = render(
      <ChipGroup options={[{ value: "a", label: "Metric", testID: "chip-a" }]} selected="a" onSelect={jest.fn()} />
    )
    const chip = getByTestId("chip-a")
    const style = StyleSheet.flatten(chip.props.style)
    const slop = chip.props.hitSlop

    expect(style.minHeight).toBe(size.chip)
    expect(style.minHeight + slop.top + slop.bottom).toBeGreaterThanOrEqual(size.touch)
  })

  it("binds the chips into a group, because a loose radio has nothing to belong to", () => {
    const { getByLabelText } = render(
      <ChipGroup options={OPTIONS} selected="b" onSelect={jest.fn()} accessibilityLabel="Period" />
    )

    expect(getByLabelText("Period").props.accessibilityRole).toBe("radiogroup")
  })
})
