/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { AccessibilityInfo } from "react-native"
import { fireEvent, render } from "@testing-library/react-native"
import { MINUTE_STEPS, RADIUS_STEPS, type Steps } from "../../../../utils/zoneSteps"

jest.mock("../../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

jest.mock("../../../index", () => ({
  TextField: require("../../../../testing/componentStubs").TextFieldStub,
  SettingRow: ({ children }: any) => children
}))

import { StepperField } from "../StepperField"

const onChange = jest.fn()
const field = (value: string, unit: string, steps: Steps) =>
  render(
    <StepperField
      label="Radius"
      value={value}
      onChange={onChange}
      unit={unit}
      steps={steps}
      keyboardType="numeric"
      placeholder="50"
      testID="field"
    />
  )

describe("StepperField", () => {
  beforeEach(() => jest.clearAllMocks())

  it("steps what is typed and reads the new value out with its unit", () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility")
    const { getByTestId } = field("164", "ft", RADIUS_STEPS)

    fireEvent.press(getByTestId("field-up"))
    expect(onChange).toHaveBeenLastCalledWith("200")
    expect(announce).toHaveBeenLastCalledWith("200 ft")

    fireEvent.press(getByTestId("field-down"))
    expect(onChange).toHaveBeenLastCalledWith("150")
  })

  it.each(["", "0", "12a", "1"])("offers no smaller value below %p, and plus still works", (value) => {
    const { getByTestId } = field(value, "min", MINUTE_STEPS)
    expect(getByTestId("field-down").props.accessibilityState.disabled).toBe(true)

    fireEvent.press(getByTestId("field-up"))
    expect(onChange).toHaveBeenLastCalledWith(value === "1" ? "2" : "1")
  })

  it("names the buttons after the field", () => {
    const { getByLabelText } = field("50", "m", RADIUS_STEPS)
    expect(getByLabelText("Radius, decrease")).toBeTruthy()
    expect(getByLabelText("Radius, increase")).toBeTruthy()
  })
})
