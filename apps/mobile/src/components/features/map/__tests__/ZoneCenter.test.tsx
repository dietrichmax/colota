import React from "react"
import { render } from "@testing-library/react-native"
import { lightColors } from "@colota/shared"

const mockMarker = jest.fn()
jest.mock("@maplibre/maplibre-react-native", () => ({
  Marker: (props: any) => {
    mockMarker(props)
    return null
  }
}))

import { ZoneCenter } from "../ZoneCenter"

it("places the cross with longitude first and passes a tap on", () => {
  const onPress = jest.fn()
  render(<ZoneCenter latitude={48.1} longitude={11.6} colors={lightColors} onPress={onPress} />)

  expect(mockMarker).toHaveBeenCalledWith(expect.objectContaining({ lngLat: [11.6, 48.1], onPress }))
})
