import React from "react"
import { fireEvent, render } from "@testing-library/react-native"

jest.mock("../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

let mockEndpoint = ""
jest.mock("../../contexts/TrackingProvider", () => ({
  useTracking: () => ({ settings: { endpoint: mockEndpoint } })
}))

jest.mock("../../components", () => {
  const R = require("react")
  const { View } = require("react-native")
  return { Container: ({ children }: any) => R.createElement(View, null, children) }
})

jest.mock("../../components/features/inspector/LocationTable", () => {
  const R = require("react")
  const { Pressable } = require("react-native")
  return {
    LocationTable: ({ locations, hasEndpoint, onSelectPoint }: any) =>
      locations.map(({ id }: any) =>
        R.createElement(Pressable, { key: id, testID: `row-${id}`, hasEndpoint, onPress: () => onSelectPoint(id) })
      )
  }
})

import { PointsScreen } from "../PointsScreen"

const show = () => {
  const navigation = { setOptions: jest.fn(), popTo: jest.fn() }
  const params = {
    date: Date.now(),
    locations: Array.from({ length: 1736 }, (_, id) => ({ id, latitude: 48, longitude: 11 }))
  }
  const screen = render(<PointsScreen {...({ navigation, route: { params } } as any)} />)
  return { navigation, screen }
}

describe("PointsScreen", () => {
  it("shows the day and the number of points in the title", () => {
    const { navigation } = show()

    const title = render(navigation.setOptions.mock.calls.at(-1)[0].headerTitle())

    expect(title.getByText("Points")).toBeTruthy()
    expect(title.getByText("Today · 1,736 points")).toBeTruthy()
  })

  it("shows the sync state only with a server", () => {
    expect(show().screen.getByTestId("row-7").props.hasEndpoint).toBe(false)

    mockEndpoint = "https://example.com"
    expect(show().screen.getByTestId("row-7").props.hasEndpoint).toBe(true)
  })

  it("returns to Location History with the pressed point", () => {
    const { navigation, screen } = show()

    fireEvent.press(screen.getByTestId("row-7"))

    expect(navigation.popTo).toHaveBeenCalledWith("Location History", { pointId: 7 }, { merge: true })
  })
})
