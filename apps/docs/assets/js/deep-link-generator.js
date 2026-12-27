/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

// The colota://setup link generator. The form is the state: every change reads it back and rebuilds the link.
import {
  API_TEMPLATE_NAMES,
  AUTH_TYPES,
  DAWARICH_MODES,
  HTTP_METHODS,
  OVERLAND_BATCH_MAX,
  OVERLAND_BATCH_MIN,
  SYNC_CONDITIONS,
  buildSetupLinkFromConfig
} from "../shared/setupSchema.ts"
import {
  ACCURACY_MODE_LABELS,
  ENDPOINT_PATTERN,
  PROFILE_CONDITION_LABELS,
  QR_MAX_SCANNABLE_LENGTH,
  buildConfig,
  newGeofence,
  newProfile
} from "./setup-config.js"
import { copyLink, field, flash, h, isShown, qrSvg, usableValue } from "./setup-form.js"

let uid = 0

const NOT_SET = ["", "-- not set --"]
const BOOL = [NOT_SET, ["true", "Enabled"], ["false", "Disabled"]]
const plain = (values) => values.map((v) => [v, v])

function control(kind, key, attrs = {}) {
  const id = `gen-${++uid}`
  if (kind === "select") {
    return h(
      "select",
      { class: "field-input", id, "data-key": key },
      attrs.options.map(([value, label]) => h("option", { value }, label))
    )
  }
  return h("input", { class: "field-input", id, "data-key": key, ...attrs })
}

const text = (label, key, attrs, show) => field(label, control("input", key, attrs), show)
const choice = (label, key, options, show) => field(label, control("select", key, { options }), show)
const row = (...fields) => h("div", { class: "gen-row" }, fields)
const section = (title, ...children) => h("section", { class: "gen-section" }, h("h3", {}, title), children)

function removeButton(label) {
  return h(
    "button",
    {
      type: "button",
      class: "button icon-button gen-remove",
      "aria-label": label,
      onclick: (e) => (e.currentTarget.closest("[data-item]").remove(), update())
    },
    "×"
  )
}

function keyValueList(list, keyPlaceholder, valuePlaceholder, addLabel) {
  const items = h("div", { class: "gen-list", "data-list": list })
  const add = () => {
    items.append(
      h(
        "div",
        { class: "gen-kv", "data-item": "" },
        h("input", {
          class: "field-input",
          "data-field": "key",
          placeholder: keyPlaceholder,
          "aria-label": keyPlaceholder
        }),
        h("input", {
          class: "field-input",
          "data-field": "value",
          placeholder: valuePlaceholder,
          "aria-label": valuePlaceholder
        }),
        removeButton("Remove")
      )
    )
    update()
  }
  return [items, h("button", { type: "button", class: "button secondary gen-add", onclick: add }, addLabel)]
}

function itemField(label, name, attrs, show) {
  const el = h("input", { class: "field-input", id: `gen-${++uid}`, "data-field": name, ...attrs })
  return field(label, el, show)
}

function itemCheck(label, name, checked) {
  return h("label", { class: "gen-check" }, h("input", { type: "checkbox", "data-field": name, checked }), label)
}

function geofenceCard() {
  const g = newGeofence()
  return h(
    "div",
    { class: "gen-card", "data-item": "" },
    row(
      itemField("Name", "name", { required: true, placeholder: "Home", value: g.name }),
      itemField("Radius (m)", "radius", { required: true, type: "number", min: "1", step: "any", placeholder: "100" })
    ),
    row(
      itemField("Latitude", "lat", { required: true, type: "number", step: "any", placeholder: "52.52" }),
      itemField("Longitude", "lon", { required: true, type: "number", step: "any", placeholder: "13.405" })
    ),
    h(
      "div",
      { class: "gen-flags" },
      itemCheck("Don't record in zone", "pauseTracking", g.pauseTracking),
      itemCheck("Turn GPS off on WiFi", "pauseOnWifi", g.pauseOnWifi)
    ),
    h(
      "div",
      { class: "gen-flags" },
      itemCheck("Turn GPS off without movement", "pauseOnMotionless", g.pauseOnMotionless),
      h("input", {
        class: "field-input",
        type: "number",
        min: "1",
        "data-field": "motionlessTimeoutMinutes",
        "data-show": "motionless",
        placeholder: "Timeout in min (default 10)",
        "aria-label": "Motionless timeout in minutes"
      })
    ),
    h(
      "div",
      { class: "gen-flags" },
      itemCheck("Stationary heartbeat", "heartbeatEnabled", g.heartbeatEnabled),
      h("input", {
        class: "field-input",
        type: "number",
        min: "1",
        "data-field": "heartbeatIntervalMinutes",
        "data-show": "heartbeat",
        placeholder: "Interval in min (default 15)",
        "aria-label": "Heartbeat interval in minutes"
      })
    ),
    h("div", { class: "gen-card-end" }, removeButton("Remove geofence"))
  )
}

function profileCard() {
  const p = newProfile()
  const condition = h(
    "select",
    { class: "field-input", id: `gen-${++uid}`, "data-field": "conditionType" },
    Object.entries(PROFILE_CONDITION_LABELS).map(([value, label]) => h("option", { value }, label))
  )
  condition.value = p.conditionType
  return h(
    "div",
    { class: "gen-card", "data-item": "" },
    row(
      itemField("Name", "name", { required: true, placeholder: "Driving" }),
      itemField("Priority", "priority", { type: "number", min: "0", placeholder: "10", value: p.priority })
    ),
    row(
      field("Condition", condition),
      itemField(
        "Speed threshold (km/h)",
        "speedKmh",
        { required: true, type: "number", min: "1", step: "any", placeholder: "30" },
        "speed"
      ),
      itemField(
        "Wi-Fi SSID",
        "ssid",
        { required: true, pattern: ".*\\S.*", title: "Enter the network's name.", placeholder: "MyNetwork" },
        "ssid"
      )
    ),
    row(
      itemField("Interval (sec)", "interval", {
        required: true,
        type: "number",
        min: "1",
        placeholder: "5",
        value: p.interval
      }),
      itemField("Distance (m)", "distance", {
        required: true,
        type: "number",
        min: "0",
        placeholder: "0",
        value: p.distance
      })
    ),
    row(
      itemField("Sync interval (sec)", "syncInterval", {
        required: true,
        type: "number",
        min: "0",
        placeholder: "0",
        value: p.syncInterval
      }),
      itemField(
        "Activation delay (sec)",
        "activationDelay",
        { type: "number", min: "0", placeholder: "0", value: p.activationDelay },
        "delays"
      ),
      itemField(
        "Deactivation delay (sec)",
        "deactivationDelay",
        { type: "number", min: "0", placeholder: "60", value: p.deactivationDelay },
        "delays"
      ),
      itemField("Accuracy filter (m)", "accuracyThreshold", {
        type: "number",
        min: "1",
        placeholder: "Tracking & sync"
      })
    ),
    h("div", { class: "gen-card-end" }, removeButton("Remove profile"))
  )
}

function cardList(list, make, addLabel) {
  const items = h("div", { class: "gen-list", "data-list": list })
  return [
    items,
    h(
      "button",
      { type: "button", class: "button secondary gen-add", onclick: () => (items.append(make()), update()) },
      addLabel
    )
  ]
}

const root = document.querySelector("[data-deep-link-generator]")
const problems = h("div", { "aria-live": "polite" })
const output = h("div", { class: "gen-output", "aria-live": "polite" })
let shownLink = null

root.append(
  section(
    "Connection",
    text("Endpoint URL", "endpoint", {
      type: "url",
      pattern: ENDPOINT_PATTERN,
      title: "Start with https:// or http:// and leave the username and password out.",
      placeholder: "https://my-server.com/api/locations"
    }),
    row(
      choice("API Template", "apiTemplate", [NOT_SET, ...plain(API_TEMPLATE_NAMES)]),
      choice("HTTP Method", "httpMethod", [NOT_SET, ...plain(HTTP_METHODS)])
    ),
    row(choice("Dawarich Mode", "dawarichMode", [NOT_SET, ...plain(DAWARICH_MODES)], "dawarich")),
    row(
      text(
        `Batch size (${OVERLAND_BATCH_MIN}-${OVERLAND_BATCH_MAX})`,
        "overlandBatchSize",
        { type: "number", min: OVERLAND_BATCH_MIN, max: OVERLAND_BATCH_MAX, placeholder: "50" },
        "batch"
      )
    ),
    row(choice("Current geofences", "sendInRegions", BOOL), choice("Enter and leave events", "sendTransitions", BOOL))
  ),
  section(
    "Tracking",
    row(
      text("Interval (seconds)", "interval", { type: "number", min: "1", placeholder: "e.g. 10" }),
      text("Distance (meters)", "distance", { type: "number", min: "0", placeholder: "e.g. 5" })
    ),
    row(
      text("Accuracy threshold (meters)", "accuracyThreshold", { type: "number", min: "1", placeholder: "e.g. 50" }),
      choice("Filter inaccurate locations", "filterInaccurateLocations", BOOL)
    ),
    row(choice("Positioning accuracy", "accuracyMode", [NOT_SET, ...Object.entries(ACCURACY_MODE_LABELS)]))
  ),
  section(
    "Sync",
    row(
      text("Sync interval (seconds)", "syncInterval", { type: "number", min: "0", placeholder: "0 = instant" }),
      text("Retry interval (seconds)", "retryInterval", { type: "number", min: "1", placeholder: "e.g. 30" })
    ),
    row(choice("Offline mode", "isOfflineMode", BOOL)),
    row(
      choice("Sync condition", "syncCondition", [NOT_SET, ...plain(SYNC_CONDITIONS)]),
      text("Wi-Fi SSID", "syncSsid", { placeholder: "MyNetwork" }, "syncSsid")
    )
  ),
  section(
    "Authentication",
    choice("Auth type", "authType", [NOT_SET, ...plain(AUTH_TYPES)]),
    row(text("Username", "authUsername", {}, "basic"), text("Password", "authPassword", { type: "password" }, "basic")),
    text("Bearer token", "authBearerToken", { type: "password", placeholder: "my-secret-token" }, "bearer")
  ),
  section("Custom Headers", keyValueList("customHeaders", "Header name", "Value", "+ Add header")),
  section("Custom Fields", keyValueList("customFields", "Key", "Value", "+ Add field")),
  section("Field Map", keyValueList("fieldMapEntries", "Source field (e.g. lat)", "Mapped name", "+ Add mapping")),
  section("Geofences", cardList("geofences", geofenceCard, "+ Add geofence")),
  section("Tracking Profiles", cardList("profiles", profileCard, "+ Add profile")),
  h("hr", { class: "gen-divider" }),
  problems,
  output
)

const value = (key) => root.querySelector(`[data-key="${key}"]`).value

function items(list) {
  return [...root.querySelectorAll(`[data-list="${list}"] > [data-item]`)].map((item) => {
    const entry = {}
    for (const el of item.querySelectorAll("[data-field]"))
      entry[el.dataset.field] = el.type === "checkbox" ? el.checked : usableValue(el)
    return entry
  })
}

function read() {
  const state = Object.fromEntries(
    [...root.querySelectorAll("[data-key]")].map((el) => [el.dataset.key, usableValue(el)])
  )
  for (const list of ["fieldMapEntries", "customFields", "customHeaders", "geofences", "profiles"])
    state[list] = items(list)
  return state
}

function visibility() {
  const template = value("apiTemplate")
  const shown = {
    dawarich: template === "dawarich",
    batch: template === "overland" || (template === "dawarich" && value("dawarichMode") === "batch"),
    syncSsid: value("syncCondition") === "wifi_ssid",
    basic: value("authType") === "basic",
    bearer: value("authType") === "bearer"
  }
  for (const el of root.querySelectorAll(".gen-section > [data-show], .gen-section > .gen-row > [data-show]"))
    el.hidden = !shown[el.dataset.show]
  for (const card of root.querySelectorAll('[data-list="geofences"] > [data-item]')) {
    card.querySelector('[data-show="motionless"]').hidden = !card.querySelector('[data-field="pauseOnMotionless"]')
      .checked
    card.querySelector('[data-show="heartbeat"]').hidden = !card.querySelector('[data-field="heartbeatEnabled"]')
      .checked
  }
  for (const card of root.querySelectorAll('[data-list="profiles"] > [data-item]')) {
    const type = card.querySelector('[data-field="conditionType"]').value
    for (const el of card.querySelectorAll('[data-show="speed"]'))
      el.hidden = type !== "speed_above" && type !== "speed_below"
    for (const el of card.querySelectorAll('[data-show="ssid"]')) el.hidden = type !== "wifi_ssid"
    for (const el of card.querySelectorAll('[data-show="delays"]')) el.hidden = type === "stationary"
  }
}

function showProblems() {
  const lines = [...root.querySelectorAll(".field-input[data-left]:invalid")].filter(isShown).map((el) => {
    const label = el.labels[0]?.textContent ?? el.getAttribute("aria-label")
    const card = el.closest("[data-item]")?.querySelector('[data-field="name"]').value
    return h(
      "li",
      {},
      card && `${card}, `,
      `${label}: ${el.validity.patternMismatch ? el.title : el.validationMessage}`
    )
  })
  const title = h("strong", {}, "The link is incomplete until you fix:")
  const box = lines.length > 0 ? h("div", { class: "gen-warning" }, title, h("ul", {}, lines)) : ""
  // An unchanged live region stays, or a screen reader repeats it on every key.
  if (problems.textContent !== (box && box.textContent)) problems.replaceChildren(box)
}

function update() {
  visibility()
  showProblems()
  const config = buildConfig(read())
  const link = Object.keys(config).length > 0 ? buildSetupLinkFromConfig(config) : ""
  // Leaving a field by clicking Copy link must not replace the button under the pointer.
  if (link === shownLink) return
  shownLink = link
  if (!link) {
    output.replaceChildren(h("p", { class: "gen-empty" }, "Fill in at least one field above to generate a setup link."))
    return
  }
  const copy = h("button", { type: "button", class: "button primary" }, "Copy link")
  copy.addEventListener("click", () => copyLink(copy, link))
  const download = h("button", { type: "button", class: "button secondary" }, "Download JSON")
  download.addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(config, null, 2)], { type: "application/json" }))
    h("a", { href: url, download: "colota-config.json" }).click()
    URL.revokeObjectURL(url)
    flash(download, "Downloaded!", "Download JSON")
  })
  const parts = [
    h("h3", {}, "Generated Link"),
    h("div", { class: "gen-link" }, link),
    h("div", { class: "gen-actions" }, copy, download),
    h("h3", {}, "QR Code"),
    h("div", { class: "gen-qr" }, qrSvg(link)),
    link.length > QR_MAX_SCANNABLE_LENGTH &&
      h(
        "div",
        { class: "gen-warning" },
        h("strong", {}, "This QR code may not be readable on all phones."),
        " The configuration is large, so the QR has dense modules. If scanning fails, use the Copy link or Download JSON button above instead."
      )
  ]
  output.replaceChildren(...parts.filter(Boolean))
}

root.addEventListener("input", update)
root.addEventListener("focusout", (event) => {
  event.target.dataset.left = ""
  update()
})
update()
