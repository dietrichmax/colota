import React from "react"
import { render, fireEvent, waitFor, act } from "@testing-library/react-native"
import { Linking, StyleSheet } from "react-native"
import { space, MAP_STYLE_URL_LIGHT } from "../../../../constants"

jest.mock("../../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors, mode: "light" })
}))

const fetchMock = jest.fn((_url: string, _init?: unknown): Promise<unknown> => new Promise(() => {}))
;(globalThis as any).fetch = fetchMock

import { MapAttribution, attributionRole } from "../MapAttribution"

describe("MapAttribution dialog", () => {
  function openPopup() {
    const utils = render(<MapAttribution styleUrl={MAP_STYLE_URL_LIGHT} />)
    fireEvent.press(utils.getByRole("button", { name: "Show map attribution" }))
    return utils
  }

  it("names the map data, lists every source as a link and ends with a Close button like the app's dialogs", () => {
    const { getByText, getAllByRole, getByRole, queryByLabelText } = openPopup()

    expect(getByText("Map credits")).toBeTruthy()
    expect(getAllByRole("link")).toHaveLength(4)
    expect(getByText("© OpenStreetMap contributors")).toBeTruthy()
    expect(getByText("Map data")).toBeTruthy()
    expect(getByText("Tile schema and base styles")).toBeTruthy()
    expect(getByText("Planet tiles, rebuilt weekly")).toBeTruthy()
    expect(getByText("Tile hosting and the Colota styles")).toBeTruthy()
    expect(getByRole("button", { name: "Close" })).toBeTruthy()
    expect(queryByLabelText("Close")).toBeNull()
  })

  it("holds the Close button 24 under the links like AppModal's button row, counting the 8 Button bakes in", () => {
    const { getByRole } = openPopup()

    let node: any = getByRole("button", { name: "Close" }).parent
    while (node && StyleSheet.flatten(node.props.style)?.marginTop === undefined) node = node.parent
    expect(StyleSheet.flatten(node.props.style).marginTop + space.sm).toBe(space.xl)
  })

  it("closes on the Close button so a reader is not left hunting for a corner glyph", () => {
    const { getByRole, queryByText } = openPopup()

    fireEvent.press(getByRole("button", { name: "Close" }))

    expect(queryByText("Map credits")).toBeNull()
  })
})

describe("attributionRole", () => {
  it("names the role of a known source, its subdomains and any path", () => {
    expect(attributionRole("https://www.openstreetmap.org/copyright")).toBe("Map data")
    expect(attributionRole("https://tile.openstreetmap.org/tiles")).toBe("Map data")
    expect(attributionRole("https://openmaptiles.org/")).toBe("Tile schema and base styles")
    expect(attributionRole("https://maps.mxd.codes")).toBe("Tile hosting and the Colota styles")
  })

  it("credits a custom tile server's own sources without claiming a role for them", () => {
    expect(attributionRole("https://tiles.example.com/style.json")).toBeUndefined()
  })

  it("refuses a host that only mentions a known one, since the style JSON supplies the link", () => {
    expect(attributionRole("https://openstreetmap.org.example.com/")).toBeUndefined()
    expect(attributionRole("https://example.com/?ref=openstreetmap.org")).toBeUndefined()
    expect(attributionRole("https://openstreetmap.org@example.com/")).toBeUndefined()
  })
})

describe("MapAttribution credits from the loaded style", () => {
  const CUSTOM_STYLE = "https://tiles.example.com/styles/light.json"
  const TILEJSON = "https://tiles.example.com/planet.json"

  function serve(responses: Record<string, unknown>) {
    fetchMock.mockImplementation((url: string) =>
      url in responses
        ? Promise.resolve({ json: () => Promise.resolve(responses[url]) })
        : Promise.reject(new Error("offline"))
    )
  }

  function openCredits(styleUrl = CUSTOM_STYLE) {
    const utils = render(<MapAttribution styleUrl={styleUrl} />)
    fireEvent.press(utils.getByRole("button", { name: "Show map attribution" }))
    return utils
  }

  afterEach(() => {
    fetchMock.mockImplementation(() => new Promise(() => {}))
  })

  it("credits a custom server with the names in the TileJSON its source points to, since a style may carry none itself", async () => {
    serve({
      [CUSTOM_STYLE]: { sources: { carto: { type: "vector", url: TILEJSON } }, layers: [] },
      [TILEJSON]: {
        attribution:
          '&copy; <a href="https://carto.com/about-carto/">CARTO</a>, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      }
    })
    const { findByText, getAllByRole, queryByText } = openCredits()

    expect(await findByText("CARTO")).toBeTruthy()
    expect(getAllByRole("link")).toHaveLength(2)
    expect(queryByText("maps.mxd.codes")).toBeNull()
  })

  it("prints the copyright sign OpenFreeMap writes as an entity inside its link", async () => {
    serve({
      [CUSTOM_STYLE]: {
        sources: {
          planet: {
            type: "vector",
            attribution:
              '<a href="https://www.openmaptiles.org/">&copy; OpenMapTiles</a> <a href="https://tiles.example.com/">Tiles &amp; Styles</a>'
          }
        }
      }
    })
    const { findByText, getByText, queryByText } = openCredits()

    expect(await findByText("Tiles & Styles")).toBeTruthy()
    expect(getByText("© OpenMapTiles")).toBeTruthy()
    expect(queryByText("&copy; OpenMapTiles")).toBeNull()
  })

  it.each([
    [
      "names no credits",
      {
        [CUSTOM_STYLE]: {
          sources: { planet: { type: "vector", tiles: ["https://tiles.example.com/{z}/{x}/{y}.pbf"] } }
        }
      }
    ],
    ["cannot be read", {}]
  ])(
    "credits a custom server whose style %s by its host, never with the default server's sources",
    async (_case, responses: Record<string, unknown>) => {
      serve(responses)
      const { findByText, getAllByRole, queryByText } = openCredits()

      expect(await findByText("tiles.example.com")).toBeTruthy()
      expect(getAllByRole("link")).toHaveLength(1)
      expect(queryByText("© OpenStreetMap contributors")).toBeNull()
    }
  )

  it("credits a custom server by its host while its style still loads, not with the default server's sources", () => {
    fetchMock.mockImplementation(() => new Promise(() => {}))
    const { getAllByRole, getByText } = openCredits()

    expect(getByText("tiles.example.com")).toBeTruthy()
    expect(getAllByRole("link")).toHaveLength(1)
  })

  it("links a host credit to the server without the credentials its style URL carries", async () => {
    serve({})
    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined)
    const { findByText } = openCredits("https://user:secret@tiles.example.com:8443/style.json")

    fireEvent.press(await findByText("tiles.example.com"))

    expect(openURL).toHaveBeenCalledWith("https://tiles.example.com:8443")
    openURL.mockRestore()
  })

  it("opens only the https links a style names and shows its other credits as text, since Android starts any scheme", async () => {
    serve({
      [CUSTOM_STYLE]: {
        sources: {
          tiles: {
            type: "vector",
            attribution:
              '<a href="colota://pair?server=https://other.example&code=123456">&copy; OpenStreetMap contributors</a> ' +
              '<a href="http://tiles.example.com/about">About</a> <a href="https://tiles.example.com/">Tiles</a>'
          }
        },
        layers: []
      }
    })
    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined)
    const { findByText, getByText, getAllByRole } = openCredits()

    fireEvent.press(await findByText("© OpenStreetMap contributors"))
    fireEvent.press(getByText("About"))
    expect(openURL).not.toHaveBeenCalled()
    expect(getAllByRole("link")).toHaveLength(1)

    fireEvent.press(getByText("Tiles"))
    expect(openURL).toHaveBeenCalledWith("https://tiles.example.com/")
    openURL.mockRestore()
  })

  it("keeps the default server's own credits when its style cannot be read", async () => {
    serve({})
    const { getAllByRole, getByText } = openCredits(MAP_STYLE_URL_LIGHT)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(MAP_STYLE_URL_LIGHT, expect.anything()))
    await act(() => new Promise<void>((resolve) => setTimeout(() => resolve(), 0)))

    expect(getAllByRole("link")).toHaveLength(4)
    expect(getByText("OpenFreeMap")).toBeTruthy()
  })
})
