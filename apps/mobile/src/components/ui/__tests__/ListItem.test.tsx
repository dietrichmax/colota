import React from "react"
import i18next from "i18next"
import { render, fireEvent } from "@testing-library/react-native"
import { StyleSheet } from "react-native"
import { lightColors } from "@colota/shared"
import { size, space } from "../../../constants"

jest.mock("../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

import { ListItem } from "../ListItem"
import { Toggle } from "../Toggle"

describe("ListItem", () => {
  afterEach(() => i18next.changeLanguage("en"))

  it("speaks its own hint in the app's language", async () => {
    await i18next.changeLanguage("hu")
    const { getByTestId, rerender } = render(<ListItem label="Napló" onPress={jest.fn()} testID="row" />)
    expect(getByTestId("row").props.accessibilityHint).toBe(i18next.t("common.opens", { label: "Napló" }))

    rerender(<ListItem label="Napló" onPress={jest.fn()} accessibilityRole="link" testID="row" />)
    expect(getByTestId("row").props.accessibilityHint).toBe(i18next.t("common.opensInBrowser", { label: "Napló" }))
  })

  it("says whether the panel it opens is showing", () => {
    // Without the expanded state TalkBack announces a plain button and the panel opening
    // below is silent. A hint is not a substitute: it is read late and never on the change.
    const { getByTestId, rerender } = render(
      <ListItem label="Map tile server" onPress={jest.fn()} expanded={false} testID="row" />
    )
    expect(getByTestId("row").props.accessibilityState.expanded).toBe(false)

    rerender(<ListItem label="Map tile server" onPress={jest.fn()} expanded testID="row" />)
    expect(getByTestId("row").props.accessibilityState.expanded).toBe(true)
  })

  it("speaks the sub after the label, because an Android label replaces the row's text", () => {
    const { getByTestId, rerender } = render(
      <ListItem label="Note" sub="Coffee stop" onPress={jest.fn()} testID="row" />
    )
    expect(getByTestId("row").props.accessibilityLabel).toBe("Note, Coffee stop")
    expect(getByTestId("row").props.accessibilityHint).toBe("Opens Note")

    rerender(<ListItem label="Note" onPress={jest.fn()} testID="row" />)
    expect(getByTestId("row").props.accessibilityLabel).toBe("Note")
  })

  it("says a link row leaves the app, so every caller inherits it instead of writing its own hint", () => {
    const { getByTestId, rerender } = render(
      <ListItem label="Feedback & help" onPress={jest.fn()} accessibilityRole="link" testID="row" />
    )
    expect(getByTestId("row").props.accessibilityHint).toBe("Opens Feedback & help in the browser")

    // An explicit hint still wins: the Play row is not a browser.
    rerender(
      <ListItem
        label="Rate the app"
        onPress={jest.fn()}
        accessibilityRole="link"
        accessibilityHint="Opens Colota in Google Play"
        testID="row"
      />
    )
    expect(getByTestId("row").props.accessibilityHint).toBe("Opens Colota in Google Play")
  })

  it("leaves expanded unset on a row that opens nothing", () => {
    const { getByTestId } = render(<ListItem label="Connection" onPress={jest.fn()} testID="row" />)
    expect(getByTestId("row").props.accessibilityState.expanded).toBeUndefined()
  })

  it("cancels the card's inset and reapplies it, so a press fills the card's width", () => {
    // The two must stay equal and opposite. If Card's padding ever stops being space.lg the
    // row silently shifts, which is the failure this pins: the content sits where the card
    // put it, and only the ripple reaches further.
    const { getByTestId } = render(<ListItem label="Connection" onPress={jest.fn()} testID="row" />)
    const style = StyleSheet.flatten(getByTestId("row").props.style)

    expect(style.marginHorizontal).toBe(-space.lg)
    expect(style.paddingHorizontal).toBe(space.lg)
    expect(style.marginHorizontal + style.paddingHorizontal).toBe(0)
  })

  it("seats a trailing control outside the body behind a hairline, so the row opens and the control allows", () => {
    const onPress = jest.fn()
    const onValueChange = jest.fn()
    const { getByTestId, getByRole, UNSAFE_getAllByType } = render(
      <ListItem
        label="Driving"
        sub="When charging"
        onPress={onPress}
        testID="row"
        trailing={<Toggle accessibilityLabel="Driving" value onValueChange={onValueChange} />}
      />
    )

    fireEvent.press(getByTestId("row"))
    expect(onPress).toHaveBeenCalledTimes(1)
    fireEvent.press(getByRole("switch", { name: "Driving", checked: true }))
    expect(onValueChange).toHaveBeenCalledWith(false)
    expect(onPress).toHaveBeenCalledTimes(1)

    const { View } = require("react-native")
    const rule = UNSAFE_getAllByType(View).find(
      (v: any) => StyleSheet.flatten(v.props.style)?.width === StyleSheet.hairlineWidth
    )
    expect(StyleSheet.flatten(rule?.props.style).height).toBe(size.iconButton)
    expect(StyleSheet.flatten(rule?.props.style).backgroundColor).toBe(lightColors.divider)
  })

  it("tints the icon and the sub, and allows two lines", () => {
    const Icon = (props: any) => {
      const { Text } = require("react-native")
      return (
        <Text testID="glyph" {...props}>
          i
        </Text>
      )
    }
    const { getByTestId, getByText } = render(
      <ListItem
        label="Driving"
        sub="Active · when charging"
        icon={Icon}
        iconColor="#123456"
        subColor="#654321"
        subLines={2}
        onPress={jest.fn()}
        testID="row"
      />
    )

    expect(getByTestId("glyph").props.color).toBe("#123456")
    expect(getByText("Active · when charging").props.numberOfLines).toBe(2)
    expect(StyleSheet.flatten(getByText("Active · when charging").props.style).color).toBe("#654321")
  })
})
