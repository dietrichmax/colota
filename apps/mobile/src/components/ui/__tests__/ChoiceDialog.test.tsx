import React from "react"
import { fireEvent, render, within } from "@testing-library/react-native"
import { ScrollView, StyleSheet } from "react-native"
import { Share2 } from "lucide-react-native"
import en from "../../../i18n/locales/en.json"
import { ChoiceDialog } from "../ChoiceDialog"

jest.mock("../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

const options = [
  { key: 1, label: "1 hour", testID: "choice-1" },
  { key: 8, label: "8 hours", sub: "Until tonight", testID: "choice-8" },
  { key: 24, label: "1 day", testID: "choice-24" }
]

function renderDialog(overrides: Partial<React.ComponentProps<typeof ChoiceDialog<number>>> = {}) {
  const props = {
    visible: true,
    title: "Share live location",
    message: "The link sends over any connection.",
    options,
    trailingIcon: Share2,
    cancelTestID: "choice-cancel",
    onSelect: jest.fn(),
    onRequestClose: jest.fn(),
    ...overrides
  }
  return { ...render(<ChoiceDialog {...props} />), props }
}

describe("ChoiceDialog", () => {
  it("gives every option a row of its own that ends in the glyph of what a tap does", () => {
    const { getByText, getByTestId } = renderDialog()

    expect(getByText("Share live location")).toBeTruthy()
    expect(getByText("The link sends over any connection.")).toBeTruthy()
    expect(getByText("Until tonight")).toBeTruthy()
    for (const option of options) {
      expect(within(getByTestId(option.testID)).getByText(option.label)).toBeTruthy()
      expect(within(getByTestId(option.testID)).getByTestId("icon-Share2")).toBeTruthy()
    }
  })

  it("hands back the tapped option's key, because a list dialog acts on the tap", () => {
    const { getByTestId, props } = renderDialog()

    fireEvent.press(getByTestId("choice-8"))

    expect(props.onSelect).toHaveBeenCalledWith(8)
  })

  it("closes without a choice from Cancel", () => {
    const { getByTestId, props } = renderDialog()

    expect(within(getByTestId("choice-cancel")).getByText(en["common.cancel"])).toBeTruthy()
    fireEvent.press(getByTestId("choice-cancel"))

    expect(props.onRequestClose).toHaveBeenCalled()
    expect(props.onSelect).not.toHaveBeenCalled()
  })

  // At 200 % text or in landscape the rows outgrow the window; the last one and Cancel must stay reachable.
  it("scrolls the message and the rows inside a dialog that fits the screen, with Cancel outside the scroll", () => {
    const { getByTestId, UNSAFE_getByType } = renderDialog()

    const scroll = within(UNSAFE_getByType(ScrollView))
    expect(scroll.getByText("The link sends over any connection.")).toBeTruthy()
    expect(scroll.getByTestId("choice-24")).toBeTruthy()
    expect(scroll.queryByTestId("choice-cancel")).toBeNull()
    expect(StyleSheet.flatten(getByTestId("dialog-card").props.style).flexShrink).toBe(1)
  })

  it("renders nothing while hidden", () => {
    const { queryByText } = renderDialog({ visible: false })

    expect(queryByText("Share live location")).toBeNull()
  })
})
