import { layersOf, rasterStyle, type MapLayer } from "../mapLayers"

const aerial: MapLayer = {
  id: "a",
  type: "raster",
  name: "Aerial",
  url: "https://tiles.example.com/{z}/{x}/{y}.png",
  attribution: "© Example",
  minZoom: 2,
  maxZoom: 18
}

describe("layersOf", () => {
  it("has none before the first read", () => {
    expect(layersOf(null)).toEqual([])
  })

  it("leaves out a layer this app can't draw, so a newer server doesn't take the others away", () => {
    const layers = [
      aerial,
      { ...aerial, id: "b", type: "pmtiles" },
      { ...aerial, id: "c", url: "http://localhost/{z}/{x}/{y}.png" },
      { ...aerial, id: "d", url: "file:///data/style.json" },
      { ...aerial, id: "e", name: undefined },
      null
    ]
    expect(layersOf(JSON.stringify(layers))).toEqual([aerial])
  })
})

describe("rasterStyle", () => {
  it("asks only for the levels the provider has and names the font the stays need", () => {
    const style = rasterStyle(aerial, "https://fonts.example.com/{fontstack}/{range}.pbf")
    expect(style.sources.layer).toEqual({
      type: "raster",
      tiles: [aerial.url],
      tileSize: 256,
      minzoom: 2,
      maxzoom: 18
    })
    expect(style.glyphs).toBe("https://fonts.example.com/{fontstack}/{range}.pbf")
    expect(rasterStyle(aerial, null)).not.toHaveProperty("glyphs")
  })
})
