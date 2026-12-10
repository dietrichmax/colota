import React from "react"
import { render, fireEvent } from "@testing-library/react-native"

jest.mock("../../components", () => {
  const R = require("react")
  const { View, Text, Pressable } = require("react-native")
  return {
    Container: ({ children }: any) => R.createElement(View, null, children),
    Card: ({ children }: any) => R.createElement(View, null, children),
    Divider: () => R.createElement(View, null),
    ListItem: ({ label, sub, testID, onPress }: any) =>
      R.createElement(
        Pressable,
        { testID, onPress },
        R.createElement(Text, null, label),
        R.createElement(Text, null, sub)
      )
  }
})

import { ImportAppsScreen } from "../ImportAppsScreen"

describe("ImportAppsScreen", () => {
  const navigation = { navigate: jest.fn() }

  beforeEach(() => jest.clearAllMocks())

  it("lists each app with the file it hands over, so the owner knows what to look for", () => {
    const api = render(<ImportAppsScreen navigation={navigation as any} />)

    expect(api.getByText("Google Timeline")).toBeTruthy()
    expect(api.getByText("Timeline export from your phone")).toBeTruthy()
    expect(api.getByText("Dawarich")).toBeTruthy()
    expect(api.getByText("Account export, a ZIP file")).toBeTruthy()
    expect(api.getByText("GeoPulse")).toBeTruthy()
    expect(api.getByText("GeoPulse export, a ZIP file")).toBeTruthy()
    expect(api.getByText("Reitti")).toBeTruthy()
    expect(api.getByText("GPX file")).toBeTruthy()
  })

  it("opens the steps of the app that was tapped", () => {
    const api = render(<ImportAppsScreen navigation={navigation as any} />)

    fireEvent.press(api.getByTestId("import-app-geopulse"))

    expect(navigation.navigate).toHaveBeenCalledWith("Import App", { app: "geopulse" })
  })
})
