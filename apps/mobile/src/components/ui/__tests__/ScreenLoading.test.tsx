import React from "react"
import { ActivityIndicator, StyleSheet } from "react-native"
import { render } from "@testing-library/react-native"
import { ScreenLoading } from "../ScreenLoading"
import { lightColors } from "@colota/shared"

jest.mock("../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }))
jest.mock("@react-navigation/native", () => ({ useRoute: () => ({ name: "Authentication" }) }))

it("shows a large centered spinner on the background color", () => {
  const { UNSAFE_getByType, toJSON } = render(<ScreenLoading />)

  const spinner = UNSAFE_getByType(ActivityIndicator)
  expect(spinner.props).toMatchObject({ size: "large", color: lightColors.primary })
  expect(StyleSheet.flatten(spinner.parent?.props.style)).toMatchObject({
    flex: 1,
    alignItems: "center",
    justifyContent: "center"
  })
  expect(StyleSheet.flatten((toJSON() as any).props.style).backgroundColor).toBe(lightColors.background)
})
