import assert from "node:assert/strict"
import { test } from "node:test"
import { creditsFrom } from "../web/src/components/features/map/credits.ts"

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
