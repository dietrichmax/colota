/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { act, render } from "@testing-library/react-native"

const mockFitBounds = jest.fn()
const mockMap = jest.fn()
const mockLayers = jest.fn()

jest.mock("../../map/ColotaMapView", () => {
  const R = require("react")
  return {
    ColotaMapView: R.forwardRef((props: any, ref: any) => {
      R.useImperativeHandle(ref, () => ({ camera: { fitBounds: mockFitBounds } }))
      mockMap(props)
      return props.children
    })
  }
})
jest.mock("../../map/GeofenceLayers", () => ({
  GeofenceLayers: (props: any) => {
    mockLayers(props)
    return null
  }
}))
jest.mock("../../map/ZoneCenter", () => {
  const R = require("react")
  const { View } = require("react-native")
  return { ZoneCenter: () => R.createElement(View, { testID: "zone-center" }) }
})
jest.mock("../../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

import { PlaceCircleMap } from "../PlaceCircleMap"
import { geofenceBounds } from "../../map/mapUtils"
import type { Geofence } from "../../../../types/global"

const circle = { latitude: 48.1, longitude: 11.5, radius: 50, name: "Home", accessibilityLabel: "Map" }
const far = { id: 2, name: "Work", lat: 52, lon: 13, radius: 900 } as Geofence
const mapProps = () => mockMap.mock.calls.at(-1)[0]

describe("PlaceCircleMap", () => {
  beforeEach(() => jest.clearAllMocks())

  it("draws other geofences but fits only its own circle", () => {
    render(<PlaceCircleMap {...circle} others={[far]} />)
    act(() => mapProps().onMapReady())

    expect(mockLayers.mock.calls.at(-1)[0].fills.features).toHaveLength(2)
    expect(mockFitBounds).toHaveBeenCalledWith(
      geofenceBounds([{ lat: 48.1, lon: 11.5, radius: 50 }]),
      expect.anything()
    )
  })

  it("can be moved and has no cross until it is used to open something", () => {
    const { queryByTestId } = render(<PlaceCircleMap {...circle} />)
    expect(mapProps().still).toBe(false)
    expect(queryByTestId("zone-center")).toBeNull()
  })

  it("stays still and marks the center when a tap opens something", () => {
    const onPress = jest.fn()
    const { getByTestId } = render(<PlaceCircleMap {...circle} onPress={onPress} />)
    expect(mapProps()).toMatchObject({ still: true, onPress })
    expect(getByTestId("zone-center")).toBeTruthy()
  })
})
