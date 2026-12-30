import assert from "node:assert/strict"
import { test } from "node:test"
import type { Map as MapLibre } from "maplibre-gl"
import {
  addLayers,
  highlight,
  nameDrawnRings,
  showDots,
  showEntries,
  showPosition
} from "../web/src/components/features/map/dayLayers.ts"
import { own } from "../web/src/components/features/map/ownName.ts"
import { addLayers as addPlaceLayers, mark, PINS, showPlaces } from "../web/src/components/features/map/placeLayers.ts"
import type { Entry, TripEntry } from "../web/src/history/timeline.ts"

// The page's colours and the canvas a stay's mark is drawn on, which Node lacks.
Object.assign(globalThis, {
  devicePixelRatio: 1,
  getComputedStyle: () => ({ getPropertyValue: () => "#000" }),
  document: {
    documentElement: {},
    createElement: () => ({
      getContext: () => ({ scale() {}, arc() {}, fill() {}, stroke() {}, getImageData: () => ({}) })
    })
  }
})

const RANDOM = /-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

const stay = {
  kind: "stay",
  start: 1_766_000_000,
  end: 1_766_003_600,
  startZone: "UTC",
  endZone: "UTC",
  latitude: 48.1,
  longitude: 11.5,
  name: "Home",
  place: null
} as Entry & { kind: "stay" }
const trip = {
  kind: "trip",
  trip: { index: 0, locations: [stay, { latitude: 48.2, longitude: 11.6 }] }
} as unknown as TripEntry

/**
 * A map as MapLibre keeps one after a style loaded: the style's sources, layers and font files are there, a name is
 * taken once, and what is written to a name goes to whoever holds it. `written` lists the names that got something.
 */
function mapWith(style: { sources: string[]; layers: string[] }) {
  const sources = new Map<string, unknown>(style.sources.map((id) => [id, null]))
  const layers = new Map<string, { source?: string }>(style.layers.map((id) => [id, {}]))
  const written: string[] = []
  const images: string[] = []
  // One file per letter, as a style can name them to learn each letter that is drawn.
  let fonts: unknown = { "Noto Sans Bold": [{ url: "https://style.example/H", "unicode-range": ["U+48"] }] }
  const layer = (id: string) => {
    assert.ok(layers.has(id), `no layer ${id}`)
    written.push(id)
  }
  const map = {
    addSource(id: string, { data }: { data: unknown }) {
      assert.ok(!sources.has(id), `Source "${id}" already exists.`)
      sources.set(id, data)
    },
    getSource: (id: string) =>
      sources.has(id) ? { setData: (data: unknown) => void (sources.set(id, data), written.push(id)) } : undefined,
    setFontFaces: (faces: unknown) => void (fonts = faces),
    addLayer(added: { id: string; source: string }) {
      assert.ok(!layers.has(added.id), `Layer "${added.id}" already exists.`)
      assert.equal(fonts, null, "the style's font files are gone before a layer of the page's can draw a name")
      layers.set(added.id, added)
    },
    addImage: (id: string) => void images.push(id),
    getFilter: () => undefined,
    getLayer: (id: string) => layers.get(id),
    setFilter: layer,
    setPaintProperty: layer,
    setLayoutProperty: layer,
    queryRenderedFeatures: () => [{ properties: { start: stay.start } }]
  }
  return { map: map as unknown as MapLibre, sources, layers, images, written }
}

test("a style that brings sources and layers named like the page's gets nothing of the day written into them", () => {
  const style = {
    sources: ["day", "dots", "position"],
    layers: ["trip-casing", "trip-line", "dots", "stay-halo", "stay-name", "stay", "position"]
  }
  const { map, sources, layers, images, written } = mapWith(style)

  addLayers(map)
  showEntries(map, [stay, trip], false)
  showPosition(map, [11.5, 48.1])
  showDots(map, trip)
  highlight(map, [stay, trip], [0], true)
  nameDrawnRings(map)

  const styles = new Set([...style.sources, ...style.layers])
  assert.deepEqual(
    written.filter((name) => styles.has(name)),
    []
  )
  // The day is on the map all the same, in sources only the page's own layers read.
  const filled = [...sources].filter(([, data]) => (data as { features: unknown[] } | null)?.features.length)
  assert.equal(filled.length, 3)
  for (const [id, { source }] of layers) {
    if (!style.layers.includes(id)) assert.ok(source && !style.sources.includes(source), `${id} reads ${source}`)
  }
  // A sprite's image of the same name would replace the page's, and a fixed name is one a style can bring.
  const added = [...sources.keys(), ...layers.keys(), ...images].filter((name) => !styles.has(name))
  assert.equal(added.length, 12, "3 sources, 7 layers and 2 images")
  for (const name of added) assert.match(name, RANDOM)
})

test("a style that brings the places map's names gets no place written into them", () => {
  const style = { sources: ["place"], layers: ["place-area", "place-edge", "place-centre", "place-name"] }
  const { map, sources, layers, written } = mapWith(style)
  const home = { id: "a", latitude: 48.1, longitude: 11.5, radius: 100, name: "Home" }

  addPlaceLayers(map, [home])
  mark(map, "a")
  showPlaces(map, [home, { ...home, id: "b", name: "Work" }])

  const styles = new Set([...style.sources, ...style.layers])
  assert.deepEqual(
    written.filter((name) => styles.has(name)),
    []
  )
  const added = [...sources.keys(), ...layers.keys()].filter((name) => !styles.has(name))
  assert.equal(added.length, 5, "1 source and 4 layers")
  for (const name of [...added, ...PINS]) assert.match(name, RANDOM)
  const [source] = added
  assert.equal(
    (sources.get(source) as { features: unknown[] }).features.length,
    4,
    "two places, each a circle and a pin"
  )
})

test("a name of the page's own differs with every call, so no style can be written to match it", () => {
  assert.match(own("day"), RANDOM)
  assert.notEqual(own("day"), own("day"))
})
