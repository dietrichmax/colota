import React from "react"
import { fireEvent, render } from "@testing-library/react-native"

jest.mock("../../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors, mode: "light" })
}))
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 24, left: 0 })
}))

import { MapLayersButton } from "../MapLayersButton"
import type { MapLayer } from "../../../../utils/mapLayers"

const aerial: MapLayer = {
  id: "a",
  type: "raster",
  name: "Bavaria aerial",
  url: "https://tiles.example.com/{z}/{x}/{y}.png?key=secret",
  attribution: "© Example",
  minZoom: 0,
  maxZoom: 18
}

function openSheet(picked: MapLayer | null) {
  const pick = jest.fn()
  const view = render(
    <MapLayersButton
      layers={{ layers: [aerial], picked, pick }}
      basemap="https://maps.example.com/style.json"
      style={{}}
    />
  )
  fireEvent.press(view.getByRole("button", { name: "Map layers" }))
  return { pick, ...view }
}

describe("MapLayersButton", () => {
  it("names the basemap by its host, checks the map that shows and never prints a layer's address", () => {
    const { getByRole, queryByText } = openSheet(aerial)

    expect(getByRole("radio", { name: "Basemap, maps.example.com" }).props.accessibilityState.checked).toBe(false)
    const layer = getByRole("radio", { name: "Bavaria aerial, From your Colota Server" })
    expect(layer.props.accessibilityState.checked).toBe(true)
    expect(queryByText(/secret/)).toBeNull()
  })

  it("picks a layer or the basemap and closes", () => {
    const { pick, getByRole, queryByRole } = openSheet(null)
    fireEvent.press(getByRole("radio", { name: /Bavaria aerial/ }))
    expect(pick).toHaveBeenLastCalledWith(aerial)
    expect(queryByRole("radio", { name: /Basemap/ })).toBeNull()

    fireEvent.press(getByRole("button", { name: "Map layers" }))
    fireEvent.press(getByRole("radio", { name: /Basemap/ }))
    expect(pick).toHaveBeenLastCalledWith(null)
  })

  it("closes on a press above the sheet and keeps the map", () => {
    const { pick, getByRole, queryByRole } = openSheet(null)
    fireEvent.press(getByRole("button", { name: "Close" }))
    expect(queryByRole("radio", { name: /Basemap/ })).toBeNull()
    expect(pick).not.toHaveBeenCalled()
  })
})
