/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { test } from "node:test"
import assert from "node:assert/strict"
import { globSync, readFileSync } from "node:fs"
import { basename } from "node:path"
import { API_TEMPLATE_NAMES, buildSetupLinkFromConfig, decodeConfig } from "../../../packages/shared/src/setupSchema.ts"
import { SETUP_CARDS, cardAddress, cardConfig } from "../assets/js/setup-cards.js"

const PASTED = {
  "home-assistant": "https://h.example/api/webhook/abc",
  overland: "https://o.example/batches?key=1",
  phonetrack: "https://n.example/index.php/apps/phonetrack/log/owntracks/tok/phone"
}

function filled(name, values = {}) {
  const typed = Object.fromEntries(
    SETUP_CARDS[name].fields.map((f) => [f.key, f.options ? Object.keys(f.options)[0] : "x"])
  )
  return cardConfig(SETUP_CARDS[name], { ...typed, address: PASTED[name] ?? "https://s.example", ...values })
}

test("every server page shows its own card, and no card is left without a page", () => {
  const pages = globSync(new URL("../docs/integrations/*.md", import.meta.url).pathname)
  const shown = pages.flatMap((page) =>
    [...readFileSync(page, "utf8").matchAll(/setup-card "([^"]+)"/g)].map((m) => [basename(page, ".md"), m[1]])
  )
  assert.deepEqual(
    shown.sort(),
    Object.keys(SETUP_CARDS)
      .sort()
      .map((name) => [name, name])
  )
})

test("each card makes the request its server reads", () => {
  const base = { httpMethod: "POST", isOfflineMode: false, auth: { type: "none" } }
  const login = { type: "basic", username: "x", password: "x" }
  const same = ["lat", "lon", "acc", "alt", "vel", "batt", "bs", "tst", "bear"]
  const expected = {
    dawarich: {
      endpoint: "https://s.example/api/v1/owntracks/points?api_key=x",
      apiTemplate: "dawarich",
      dawarichMode: "single"
    },
    geopulse: { endpoint: "https://s.example/api/colota", apiTemplate: "geopulse", auth: login },
    "home-assistant": {
      endpoint: PASTED["home-assistant"],
      apiTemplate: "custom",
      fieldMap: Object.fromEntries(same.map((name) => [name, name])),
      customFields: [{ key: "tid", value: "x" }]
    },
    overland: { endpoint: PASTED.overland, apiTemplate: "overland", syncInterval: 300 },
    owntracks: { endpoint: "https://s.example/pub", apiTemplate: "owntracks", auth: login },
    phonetrack: {
      endpoint: "https://n.example/index.php/apps/phonetrack/logPost/tok/phone",
      apiTemplate: "phonetrack"
    },
    reitti: { endpoint: "https://s.example/api/v1/ingest/owntracks?token=x", apiTemplate: "reitti" },
    traccar: {
      endpoint: "https://s.example",
      apiTemplate: "traccar",
      httpMethod: "GET",
      customFields: [{ key: "id", value: "x" }]
    }
  }
  for (const name of Object.keys(SETUP_CARDS)) assert.deepEqual(filled(name), { ...base, ...expected[name] }, name)
  assert.equal(filled("traccar", { method: "POST" }).httpMethod, "POST")
  assert.deepEqual(filled("dawarich", { mode: "batch" }), {
    ...base,
    endpoint: "https://s.example/api/v1/overland/batches?api_key=x",
    apiTemplate: "dawarich",
    dawarichMode: "batch",
    syncInterval: 300
  })
})

test("every card names a template the app knows and switches offline mode off, or nothing would be sent", () => {
  for (const name of Object.keys(SETUP_CARDS)) {
    assert.ok(API_TEMPLATE_NAMES.includes(filled(name).apiTemplate), name)
    assert.equal(filled(name).isOfflineMode, false, name)
  }
})

test("a pasted endpoint, a trailing slash and a subfolder lead to the same server", () => {
  const url = (name, typed) => cardAddress(SETUP_CARDS[name], typed).url
  assert.equal(url("dawarich", " https://d.example/ "), "https://d.example")
  assert.equal(url("dawarich", "https://d.example/api/v1/overland/batches?api_key=old"), "https://d.example")
  assert.equal(url("dawarich", "http://192.168.1.5:3000/dawarich/"), "http://192.168.1.5:3000/dawarich")
  assert.equal(url("owntracks", "https://d.example/pub"), "https://d.example")
  assert.equal(url("owntracks", "https://d.example/public"), "https://d.example/public")
})

test("an address the app would reject or the phone can't reach gives a hint and no link", () => {
  const phoneItself = [
    "localhost:3000",
    "localhost.",
    "dawarich.localhost",
    "127.0.0.1",
    "0.0.0.0:3000",
    "[::1]",
    "[::]"
  ]
  const refused = ["d.example", "ftp://d.example", "https://me:pw@d.example"]
  for (const address of [...refused, ...phoneItself.map((host) => `http://${host}`)]) {
    assert.ok(cardAddress(SETUP_CARDS.dawarich, address).hint, address)
    assert.equal(filled("dawarich", { address }), null, address)
  }
  assert.equal(filled("phonetrack", { address: "https://n.example/apps/phonetrack/log/gpslogger/tok/phone" }), null)
})

test("a server whose name only looks like the phone's own address gets a link", () => {
  assert.ok(filled("dawarich", { address: "https://localhost.example" }))
  assert.ok(filled("dawarich", { address: "https://mylocalhost" }))
  assert.ok(filled("dawarich", { address: "https://127.example" }))
})

test("a card without credentials clears the last server's, or the new one would receive them", () => {
  assert.deepEqual(filled("reitti").auth, { type: "none" })
  assert.deepEqual(filled("home-assistant", { tid: "" }).customFields, [{ key: "tid", value: "colota" }])
})

test("Home Assistant's cloud address is a webhook URL too", () => {
  const address = "https://hooks.nabu.casa/abc"
  assert.equal(filled("home-assistant", { address }).endpoint, address)
  assert.equal(filled("home-assistant", { address: "https://h.example" }), null)
})

test("PhoneTrack's logPost URL stays as it is, and a URL without a device name gives no link", () => {
  const address = "https://n.example/apps/phonetrack/logPost/tok/phone"
  assert.equal(filled("phonetrack", { address }).endpoint, address)
  assert.equal(filled("phonetrack", { address: "https://n.example/apps/phonetrack/log/owntracks/tok" }), null)
})

test("half a login gives no link, because the app would fill in the last server's half", () => {
  assert.equal(filled("owntracks", { username: "" }), null)
  assert.equal(filled("owntracks", { password: "" }), null)
})

test("a missing key gives no link, missing optional credentials give one without a login", () => {
  assert.equal(filled("reitti", { token: " " }), null)
  assert.deepEqual(filled("owntracks", { username: "", password: "" }).auth, { type: "none" })
  assert.deepEqual(filled("owntracks").auth, { type: "basic", username: "x", password: "x" })
})

test("credentials outside Latin-1 arrive as typed", () => {
  const { searchParams } = new URL(
    buildSetupLinkFromConfig(filled("geopulse", { username: "Łukasz", password: " pä€😀 " }))
  )
  const { auth } = decodeConfig(searchParams.get("config"))
  assert.deepEqual(auth, { type: "basic", username: "Łukasz", password: " pä€😀 " })
  assert.equal(new URL(filled("dawarich", { token: "a&b=ł" }).endpoint).searchParams.get("api_key"), "a&b=ł")
})
