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

const WORLD = [-180, -85, 180, 85]
const AREAS = creditAreas({
  sources: [
    { label: "World", url: "https://world.example", maxzoom: 11, bounds: WORLD },
    { label: "World", minzoom: 12, maxzoom: null, bounds: WORLD },
    { label: "Alps", minzoom: 12, bounds: [9, 45, 17, 48] },
    { label: "Fiji", url: "javascript:alert(1)", minzoom: 12, bounds: [177, -20, 180, -15] }
  ]
})!
const names = (zoom: number, view: View) => creditsInView(AREAS, zoom, view).map(({ label }) => label)

test("only the sources in the view and at its zoom are credited, each once", () => {
  assert.deepEqual(names(11, [10, 46, 11, 47]), ["World"])
  assert.deepEqual(names(12, [10, 46, 11, 47]), ["World", "Alps"])
  assert.deepEqual(names(12, [16, 47, 20, 50]), ["World", "Alps"], "a view that only touches the area counts")
})

test("a view beside, above or below an area doesn't credit it", () => {
  for (const view of [
    [0, 46, 8, 47],
    [18, 46, 20, 47],
    [10, 49, 11, 50],
    [10, 40, 11, 44]
  ] as View[])
    assert.deepEqual(names(12, view), ["World"])
})

test("a view past the date line finds the areas on both sides", () => {
  assert.deepEqual(names(14, [-183, -19, -181, -18]), ["World", "Fiji"])
  assert.deepEqual(names(14, [537, -19, 538, -18]), ["World", "Fiji"])
})

test("a credit links to https only", () => {
  assert.deepEqual(creditsInView(AREAS, 5, [0, 0, 1, 1]), [{ label: "World", url: "https://world.example/" }])
  assert.deepEqual(creditsInView(AREAS, 14, [178, -19, 179, -18]).at(-1), { label: "Fiji" })
})

test("a file with an area that can't be read gives none, so the source's own attribution stays", () => {
  const good = { label: "A", bounds: WORLD }
  for (const broken of [null, { bounds: WORLD }, { label: "B" }, { label: "B", bounds: [177, -20, -178, -15] }])
    assert.equal(creditAreas({ sources: [good, broken] }), null)
  assert.equal(creditAreas(null), null)
  assert.equal(creditAreas({}), null)
})
