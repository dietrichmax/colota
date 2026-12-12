import assert from "node:assert/strict"
import { test } from "node:test"
import { type Route, routeFrom, routeHash, SETTINGS_TABS } from "../web/src/utils/route.ts"

test("every page and settings section reads back from its own address, so a reload or the back gesture lands there", () => {
  const routes: Route[] = [
    { page: "history", tab: null },
    { page: "places", tab: null },
    { page: "places", tab: null, placeId: "AAAAAAAAAAAAAAAAAAAAAg" },
    { page: "settings", tab: null },
    ...SETTINGS_TABS.map((tab): Route => ({ page: "settings", tab })),
    { page: "addPhone", tab: null },
    { page: "import", tab: null }
  ]
  for (const route of routes) assert.deepEqual(routeFrom(routeHash(route)), route)
  assert.equal(new Set(routes.map(routeHash)).size, routes.length, "no two pages share an address")
})

test("the addresses stay as they were given out, so bookmarks keep working", () => {
  assert.equal(routeHash({ page: "history", tab: null }), "#history")
  assert.equal(routeHash({ page: "settings", tab: null }), "#settings")
  assert.equal(routeHash({ page: "settings", tab: "devices" }), "#settings/devices")
  assert.equal(routeHash({ page: "addPhone", tab: null }), "#add-phone")
  assert.equal(routeHash({ page: "import", tab: null }), "#import")
  assert.equal(routeHash({ page: "places", tab: null }), "#places")
  assert.equal(
    routeHash({ page: "places", tab: null, placeId: "AAAAAAAAAAAAAAAAAAAAAg" }),
    "#places/AAAAAAAAAAAAAAAAAAAAAg"
  )
})

test("an address that names no page opens the history, and an unknown section the settings list", () => {
  for (const hash of ["", "#", "#days", "#history/settings", "#invite=abc", "#live=abc.def"]) {
    assert.deepEqual(routeFrom(hash), { page: "history", tab: null }, hash)
  }
  assert.deepEqual(routeFrom("#settings/billing"), { page: "settings", tab: null })
  assert.deepEqual(routeFrom("#settings/Devices"), { page: "settings", tab: null })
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
