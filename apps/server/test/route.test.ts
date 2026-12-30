import assert from "node:assert/strict"
import { test } from "node:test"
import { placeBackOf, type Route, routeFrom, routeHash, SETTINGS_TABS } from "../web/src/utils/route.ts"

test("every page and settings section reads back from its own address, so a reload or the back gesture lands there", () => {
  const routes: Route[] = [
    { page: "history", tab: null },
    { page: "places", tab: null },
    { page: "places", tab: null, placeId: "AAAAAAAAAAAAAAAAAAAAAg" },
    { page: "places", tab: null, placeId: "AAAAAAAAAAAAAAAAAAAAAg", photos: true },
    { page: "settings", tab: null },
    ...SETTINGS_TABS.map((tab): Route => ({ page: "settings", tab })),
    { page: "addPhone", tab: null },
    { page: "import", tab: null },
    { page: "hiddenPhotos", tab: null },
    { page: "trip", tab: null, date: "2026-12-13", start: 1_797_142_680 }
  ]
  for (const route of routes) assert.deepEqual(routeFrom(routeHash(route)), route)
  assert.equal(new Set(routes.map(routeHash)).size, routes.length, "no two pages share an address")
})

test("the addresses stay as they were given out, so bookmarks keep working", () => {
  assert.equal(routeHash({ page: "history", tab: null }), "#history")
  assert.equal(routeHash({ page: "settings", tab: null }), "#settings")
  assert.equal(routeHash({ page: "settings", tab: "phones" }), "#settings/phones")
  assert.equal(routeHash({ page: "addPhone", tab: null }), "#add-phone")
  assert.equal(routeHash({ page: "import", tab: null }), "#import")
  assert.equal(routeHash({ page: "places", tab: null }), "#places")
  assert.equal(
    routeHash({ page: "places", tab: null, placeId: "AAAAAAAAAAAAAAAAAAAAAg" }),
    "#places/AAAAAAAAAAAAAAAAAAAAAg"
  )
  assert.equal(
    routeHash({ page: "trip", tab: null, date: "2026-12-13", start: 1_797_142_680 }),
    "#trip/2026-12-13/1797142680"
  )
})

test("an address that names no page opens the history, and an unknown section the settings list", () => {
  for (const hash of ["", "#", "#days", "#history/settings", "#invite=abc", "#live=abc.def"]) {
    assert.deepEqual(routeFrom(hash), { page: "history", tab: null }, hash)
  }
  assert.deepEqual(routeFrom("#settings/billing"), { page: "settings", tab: null })
  assert.deepEqual(routeFrom("#settings/Phones"), { page: "settings", tab: null })
  assert.deepEqual(routeFrom("#settings/"), { page: "settings", tab: null })
})

test("an address with something but a place's ID after places opens the list", () => {
  for (const hash of [
    "#places/",
    "#places/home",
    "#places/AAAAAAAAAAAAAAAAAAAAAB",
    "#places/AAAAAAAAAAAAAAAAAAAAAg/x"
  ]) {
    assert.deepEqual(routeFrom(hash), { page: "places", tab: null }, hash)
  }
})

test("a trip's address without a real date or a start in whole seconds opens the history, as any unknown address does", () => {
  for (const hash of [
    "#trip",
    "#trip/2026-12-13",
    "#trip/2026-12-13/",
    "#trip/2026-02-30/1797142680",
    "#trip/2026-13-01/1797142680",
    "#trip/13.12.2026/1797142680",
    "#trip/2026-12-13/1797142680.5",
    "#trip/2026-12-13/-1797142680",
    "#trip/2026-12-13/01797142680",
    "#trip/2026-12-13/17971426800000",
    "#trip/2026-12-13/1797142680/x"
  ]) {
    assert.deepEqual(routeFrom(hash), { page: "history", tab: null }, hash)
  }
})

test("a place's page goes back to History when a stay's Place details opened it, and to the list from anywhere else", () => {
  const history: Route = { page: "history", tab: null }
  const places: Route = { page: "places", tab: null }
  assert.deepEqual(placeBackOf("#history"), history)
  assert.deepEqual(placeBackOf(""), history, "the bare address is History")
  assert.deepEqual(placeBackOf("#places"), places)
  assert.deepEqual(placeBackOf(undefined), places, "a page opened from a bookmark or a new tab has no back")
})
