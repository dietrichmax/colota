import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { registerHooks } from "node:module"
import { after, test } from "node:test"
import { transformSync } from "esbuild"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { SettingsTab } from "../web/src/utils/route.ts"

// Render the page in Node without loading styles or starting the password worker.
const hooks = registerHooks({
  load(url, context, next) {
    if (url.endsWith(".css") || url.endsWith("?worker&url")) {
      return { format: "module", shortCircuit: true, source: 'export default ""' }
    }
    if (!url.endsWith(".tsx")) return next(url, context)
    const { code } = transformSync(readFileSync(new URL(url), "utf8"), { loader: "tsx", jsx: "automatic" })
    return { format: "module", shortCircuit: true, source: code }
  }
})

let narrow = false
Object.assign(globalThis, { window: {}, matchMedia: () => ({ matches: narrow }) })
after(() => {
  hooks.deregister()
  Reflect.deleteProperty(globalThis, "window")
  Reflect.deleteProperty(globalThis, "matchMedia")
})
const { SettingsPage } = await import(new URL("../web/src/pages/SettingsPage.tsx", import.meta.url).href)
const { NavRail } = await import(new URL("../web/src/components/ui/NavRail.tsx", import.meta.url).href)
const { DayPage } = await import(new URL("../web/src/pages/DayPage.tsx", import.meta.url).href)
const { PlacesPage } = await import(new URL("../web/src/pages/PlacesPage.tsx", import.meta.url).href)

test("History and Places keep the title and account outside the wrapping context while loading", () => {
  const props = { recoveryKey: new Uint8Array(32), accountMenu: createElement("button", null, "Account") }
  const place = { from: "2026-11-09", to: "2026-11-09", selected: null, day: null }
  for (const [title, page] of [
    ["History", createElement(DayPage, { ...props, place })],
    ["Places", createElement(PlacesPage, { ...props, stays: { kind: "reading" } })]
  ] as const) {
    const html = renderToStaticMarkup(page)
    assert.ok(html.includes(`class="workspace-header"><h1>${title}</h1>`))
    assert.match(html, /class="workspace-context [^"]*".*class="workspace-actions".*<button>Account<\/button>/s)
  }
})

test("the day and range summaries precede the map in reading order while history loads", () => {
  for (const to of ["2026-11-09", "2026-11-15"]) {
    const place = { from: "2026-11-09", to, selected: null, day: null }
    const html = renderToStaticMarkup(createElement(DayPage, { place, recoveryKey: new Uint8Array(32) }))
    const summary = html.indexOf('id="view-list"')
    assert.ok(summary !== -1 && summary < html.indexOf('id="view-map"'))
  }
})

test("navigation marks exactly one destination, including on detail pages", () => {
  for (const [page, label] of Object.entries({ trip: "History", places: "Places", settings: "Settings" })) {
    const html = renderToStaticMarkup(createElement(NavRail, { page }))
    const current = [...html.matchAll(/<a [^>]*aria-current="page"[^>]*>(.*?)<\/a>/g)]
    assert.equal(current.length, 1)
    assert.ok(current[0][1].endsWith(label))
  }
})

function render(role: "admin" | "user", tab: SettingsTab | null, phone = false) {
  narrow = phone
  const me = { role, name: "Sam", email: "sam@example.org", version: "2.3.4", sendsMail: false }
  return renderToStaticMarkup(createElement(SettingsPage, { me, tab }))
}

test("admins see personal settings first and server administration at the existing addresses", () => {
  const html = render("admin", "users")
  const nav = html.match(/<nav[^>]*>(.*?)<\/nav>/s)![1]
  const [personal, admin] = nav.split(">Server administration</h2>")
  const tabs = (part: string) => Array.from(part.matchAll(/href="#settings\/(\w+)"/g), (match) => match[1])
  assert.match(personal, />Personal<\/h2>/)
  assert.deepEqual(tabs(personal), ["account", "devices", "storage", "transfer", "trash"])
  assert.deepEqual(tabs(admin), ["users", "backups"])
  assert.match(admin, /href="#settings\/users"[^>]*aria-current="page"/)
  assert.match(admin, />Backups and updates</)
})

test("non-admins see the version at the backups address without administration links", () => {
  const html = render("user", "backups", true)
  assert.doesNotMatch(html, /Server administration|#settings\/users|Backups and updates/)
  assert.match(html, /href="#settings\/backups"[^>]*aria-current="page"/)
  assert.match(html, />Server version<\/h1>/)
  assert.match(html, /settings-panel.*>Version<\/span>2\.3\.4/s)
})

test("a non-admin opening Users gets Account and the phone list has no current section", () => {
  const html = render("user", "users")
  assert.match(html, />Account<\/h1>/)
  assert.match(html, /href="#settings\/account"[^>]*aria-current="page"/)
  assert.doesNotMatch(render("user", null, true), /aria-current/)
})
