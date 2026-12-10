import React from "react"
import { render, fireEvent, waitFor } from "@testing-library/react-native"

jest.mock("../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

const mockPickImportSource = jest.fn()
jest.mock("../../services/ImportService", () => ({
  __esModule: true,
  default: { pickImportSource: (...a: unknown[]) => mockPickImportSource(...a) }
}))

const mockShowAlert = jest.fn()
jest.mock("../../services/modalService", () => ({ showAlert: (...a: unknown[]) => mockShowAlert(...a) }))

jest.mock("../../utils/logger", () => ({ logger: { error: jest.fn() } }))

jest.mock("../../components", () => {
  const R = require("react")
  const { View, Text, Pressable } = require("react-native")
  return {
    Container: ({ children }: any) => R.createElement(View, null, children),
    Card: ({ children }: any) => R.createElement(View, null, children),
    FieldMessage: ({ children }: any) => R.createElement(Text, null, children),
    Button: ({ title, onPress, testID }: any) =>
      R.createElement(Pressable, { testID, onPress }, R.createElement(Text, null, title))
  }
})

import { ImportAppScreen } from "../ImportAppScreen"

describe("ImportAppScreen", () => {
  const navigation = { setOptions: jest.fn(), popTo: jest.fn() }
  const renderScreen = (app: string) =>
    render(<ImportAppScreen navigation={navigation as any} route={{ params: { app } } as any} />)

  beforeEach(() => jest.clearAllMocks())

  it("titles the screen with the app and numbers its steps in order", () => {
    const api = renderScreen("dawarich")

    expect(navigation.setOptions).toHaveBeenCalledWith({ headerTitle: "Dawarich" })
    expect(api.getByText("1")).toBeTruthy()
    expect(api.getByText("In Dawarich, open your account settings and tap Export my data.")).toBeTruthy()
    expect(api.getByText("3")).toBeTruthy()
    expect(api.getByText("Tap Choose file and pick the ZIP without unpacking it.")).toBeTruthy()
  })

  it("shows the note only for an app that has one", () => {
    expect(renderScreen("google_timeline").queryByText(/Records\.json from Google Takeout/)).toBeTruthy()
    expect(renderScreen("reitti").queryByText(/Records\.json/)).toBeNull()
  })

  it("hands the chosen file back to Export & import, which shows the preview", async () => {
    mockPickImportSource.mockResolvedValue({ uri: "content://geopulse.zip", displayName: "geopulse.zip" })
    const api = renderScreen("geopulse")

    fireEvent.press(api.getByTestId("choose-file-btn"))

    await waitFor(() =>
      expect(navigation.popTo).toHaveBeenCalledWith(
        "Export & Import",
        { importUri: "content://geopulse.zip" },
        { merge: true }
      )
    )
  })

  it("stays on the steps when the picker is closed without a file", async () => {
    mockPickImportSource.mockResolvedValue(null)
    const api = renderScreen("reitti")

    fireEvent.press(api.getByTestId("choose-file-btn"))

    await waitFor(() => expect(mockPickImportSource).toHaveBeenCalled())
    expect(navigation.popTo).not.toHaveBeenCalled()
  })

  it("says so when the picker does not open", async () => {
    mockPickImportSource.mockRejectedValue(new Error("no activity"))
    const api = renderScreen("reitti")

    fireEvent.press(api.getByTestId("choose-file-btn"))

    await waitFor(() =>
      expect(mockShowAlert).toHaveBeenCalledWith("Could not open the picker", expect.any(String), "error")
    )
    expect(navigation.popTo).not.toHaveBeenCalled()
  })
})
