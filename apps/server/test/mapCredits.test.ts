import assert from "node:assert/strict"
import { test } from "node:test"
import { creditAreas, creditsFrom, creditsInView, type View } from "../web/src/components/features/map/credits.ts"

test("the credits OpenFreeMap names keep their links and the words between them", () => {
  const html =
    '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> ' +
    '<a href="https://www.openmaptiles.org/" target="_blank">&copy; OpenMapTiles</a> ' +
    'Data from <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>'

  assert.deepEqual(creditsFrom(html), [
    { label: "OpenFreeMap", url: "https://openfreemap.org/" },
    { label: "© OpenMapTiles", url: "https://www.openmaptiles.org/" },
    { label: "Data from" },
    { label: "OpenStreetMap", url: "https://www.openstreetmap.org/copyright" }
  ])
})

test("separators between links go, since the map spaces the credits itself", () => {
  assert.deepEqual(creditsFrom("<a href='https://a.example'>A</a> | <a href='https://b.example'>B</a>, 2026"), [
    { label: "A", url: "https://a.example/" },
    { label: "B", url: "https://b.example/" },
    { label: "2026" }
  ])
})

test("plain text and entities read as a person would see them", () => {
  assert.deepEqual(creditsFrom("&#169; Bayern &amp; S&#xF6;hne"), [{ label: "© Bayern & Söhne" }])
  assert.deepEqual(creditsFrom(""), [])
})

test("a provider can place no script: other links lose their address and tags fall away", () => {
  assert.deepEqual(creditsFrom('<a href="javascript:alert(1)">Click</a><img src=x onerror=alert(1)><b>Tiles</b>'), [
    { label: "Click" },
    { label: "Tiles" }
  ])
  assert.deepEqual(creditsFrom('<a href="java&#115;cript:alert(1)">Click</a>'), [{ label: "Click" }])
})

test("a provider's broken or hostile credits neither throw nor freeze the page", () => {
  assert.deepEqual(creditsFrom(["© Tiles"]), [])
  assert.deepEqual(creditsFrom("<a name=tiles>Tiles</a>"), [{ label: "Tiles" }])
  // Hangs past the test's timeout where a pattern backtracks over the whole text.
  creditsFrom("<a " + "href=x".repeat(20_000))
  creditsFrom("<".repeat(200_000))
})

const square = (west: number, south: number, east: number, north: number) => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
  [west, south]
]
const WORLD = [-180, -85, 180, 85]
// A worldwide source, hidden from zoom 12 on where a sharper one covers it, as maps.mxd.codes credits its imagery.
const AREAS = creditAreas({
  sources: [
    { short: "World", url: "https://world.example", minzoom: 0, maxzoom: 11, bounds: WORLD },
    { short: "World", minzoom: 12, bounds: WORLD, coverage: [[square(-180, -85, 180, 85), square(10, 40, 20, 50)]] },
    { short: "Sharp", minzoom: 12, bounds: [9, 39, 21, 51], coverage: [[square(9, 39, 21, 51)]] },
    {
      short: "Wedge",
      minzoom: 12,
      bounds: [30, 0, 40, 10],
      coverage: [
        [
          [
            [30, 0],
            [40, 0],
            [30, 10],
            [30, 0]
          ]
        ]
      ]
    },
    { short: "Fiji", url: "javascript:alert(1)", minzoom: 12, bounds: [177, -20, 180, -15] }
  ]
})!
const names = (zoom: number, view: View) => creditsInView(AREAS, zoom, view).map(({ label }) => label)

test("only the sources drawn in the view and at its zoom are credited, each once", () => {
  assert.deepEqual(names(5, [12, 42, 13, 43]), ["World"])
  assert.deepEqual(names(14, [12, 42, 13, 43]), ["Sharp"])
  assert.deepEqual(names(14, [8, 42, 13, 43]), ["World", "Sharp"])
  assert.deepEqual(names(14, [-60, 0, -59, 1]), ["World"])
})

test("a source counts where its area lies, not everywhere in its bounding box", () => {
  assert.deepEqual(names(14, [38, 8, 39, 9]), ["World"])
  assert.deepEqual(names(14, [31, 1, 32, 2]), ["World", "Wedge"])
})

test("an area inside the view or cut by it without a corner in it is credited", () => {
  assert.deepEqual(names(12, [25, -5, 45, 15]), ["World", "Wedge"])
  assert.deepEqual(names(12, [33, -5, 34, 15]), ["World", "Wedge"])
})

test("a view past the date line finds the areas on both sides", () => {
  assert.deepEqual(names(14, [-183, -19, -179, -18]), ["World", "Fiji"])
  assert.deepEqual(names(14, [178, -19, 181, -18]), ["World", "Fiji"])
})

test("links stay https only, and a file of another shape gives none, so the full attribution stays", () => {
  assert.deepEqual(creditsInView(AREAS, 5, [0, 0, 1, 1]), [{ label: "World", url: "https://world.example/" }])
  assert.deepEqual(creditsInView(AREAS, 14, [178, -19, 179, -18]).at(-1), { label: "Fiji" })
  for (const file of [
    null,
    {},
    { sources: [{ short: "A" }] },
    { sources: [{ short: "A", bounds: WORLD, coverage: [1] }] }
  ])
    assert.equal(creditAreas(file), null)
})
