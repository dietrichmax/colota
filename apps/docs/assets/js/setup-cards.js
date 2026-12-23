/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

// What each server page's setup card asks for and the colota://setup config it makes. No imports, so the test runs it in Node.

const API_KEY = { key: "token", label: "API key", secret: true }
const USERNAME = { key: "username", label: "Username" }
const PASSWORD = { key: "password", label: "Password", secret: true }
const address = (label, placeholder) => ({ key: "address", label, placeholder })
const basicAuth = ({ username, password }) => ({ auth: { type: "basic", username, password } })

// The app sends no batches on Instant, its default sync interval.
const BATCHED = { syncInterval: 300 }

// `path` is the route a card adds to the address. A card with `pasted` takes a complete URL as it is, if it matches.
export const SETUP_CARDS = {
  dawarich: {
    path: "/api/v1",
    fields: [
      address("Dawarich address", "https://dawarich.example.com"),
      API_KEY,
      { key: "mode", label: "Dawarich mode", options: { single: "Single point", batch: "Batch (Overland)" } }
    ],
    config: (url, { token, mode }) => ({
      endpoint: `${url}/api/v1/${mode === "batch" ? "overland/batches" : "owntracks/points"}?api_key=${encodeURIComponent(token)}`,
      apiTemplate: "dawarich",
      dawarichMode: mode,
      ...(mode === "batch" && BATCHED)
    })
  },
  geopulse: {
    path: "/api",
    fields: [address("GeoPulse address", "https://geopulse.example.com"), USERNAME, PASSWORD],
    config: (url, values) => ({ endpoint: `${url}/api/colota`, apiTemplate: "geopulse", ...basicAuth(values) })
  },
  "home-assistant": {
    pasted: /\/api\/webhook\/|\/\/hooks\.nabu\.casa\//,
    fields: [
      address("Webhook URL", "https://homeassistant.example.com/api/webhook/..."),
      { key: "tid", label: "Device name (optional)", placeholder: "colota", optional: true }
    ],
    config: (url, { tid }) => ({
      endpoint: url,
      apiTemplate: "custom",
      fieldMap: Object.fromEntries(
        ["lat", "lon", "acc", "alt", "vel", "batt", "bs", "tst", "bear"].map((name) => [name, name])
      ),
      customFields: [{ key: "tid", value: tid || "colota" }]
    })
  },
  overland: {
    fields: [address("Batch URL", "https://overland.example.com/")],
    pasted: /./,
    config: (url) => ({ endpoint: url, apiTemplate: "overland", ...BATCHED })
  },
  owntracks: {
    path: "/pub",
    fields: [
      address("Recorder address", "https://owntracks.example.com"),
      { ...USERNAME, label: "Username (optional)", optional: true },
      { ...PASSWORD, label: "Password (optional)", optional: true }
    ],
    config: (url, values) => ({
      endpoint: `${url}/pub`,
      apiTemplate: "owntracks",
      ...((values.username || values.password) && basicAuth(values))
    })
  },
  phonetrack: {
    pasted: /\/phonetrack\/(log\/owntracks|logPost)\/[^/]+\/[^/]+/,
    fields: [address("OwnTracks link", "https://nextcloud.example.com/apps/phonetrack/log/owntracks/...")],
    // PhoneTrack's OwnTracks route drops speed and bearing, and its page shows no logPost URL to copy.
    config: (url) => ({ endpoint: url.replace("/log/owntracks/", "/logPost/"), apiTemplate: "phonetrack" })
  },
  reitti: {
    path: "/api/v1/ingest",
    fields: [address("Reitti address", "https://reitti.example.com"), { ...API_KEY, label: "API token" }],
    config: (url, { token }) => ({
      endpoint: `${url}/api/v1/ingest/owntracks?token=${encodeURIComponent(token)}`,
      apiTemplate: "reitti"
    })
  },
  traccar: {
    fields: [
      address("Traccar address", "http://192.168.1.10:5055"),
      { key: "id", label: "Device identifier" },
      { key: "method", label: "HTTP method", options: { GET: "GET (OsmAnd)", POST: "POST (Traccar JSON)" } }
    ],
    config: (url, { id, method }) => ({
      endpoint: url,
      apiTemplate: "traccar",
      httpMethod: method,
      customFields: [{ key: "id", value: id }]
    })
  }
}

/** The URL a card builds on, none when it can't work, and a hint about what to change. */
export function cardAddress({ path, pasted, fields }, typed) {
  let url
  try {
    url = new URL(typed.trim())
  } catch {
    url = null
  }
  if (!url || !/^https?:\/\//i.test(typed.trim())) return { hint: "Start the address with https:// or http://." }
  if (url.username || url.password) return { hint: "Leave the username and password out of the address." }
  if (/^((.*\.)?localhost\.?|127\.[\d.]+|0\.0\.0\.0|\[::1?\])$/.test(url.hostname))
    return { hint: "On your phone this address means the phone itself. Use your server's address in the network." }
  if (pasted && !pasted.test(url.href)) return { hint: `Paste the complete ${fields[0].label}.` }
  const hint =
    url.protocol === "http:" ? "Colota allows http:// only for private addresses. A public server needs https://." : ""
  if (pasted) return { url: url.href, hint }
  const cut = path ? `${url.pathname}/`.indexOf(`${path}/`) : -1
  const base = cut < 0 ? url.pathname : url.pathname.slice(0, cut)
  return { url: url.origin + base.replace(/\/+$/, ""), hint }
}

/** Null until every required field is usable, so no half-filled link is offered. */
export function cardConfig(card, typed) {
  const { url } = cardAddress(card, typed.address)
  const values = Object.fromEntries(
    Object.entries(typed).map(([key, value]) => [key, key === "password" ? value : value.trim()])
  )
  if (!url || card.fields.some(({ key, optional }) => !optional && !values[key])) return null
  // The app keeps the stored half of a login that comes without it.
  if (Boolean(values.username) !== Boolean(values.password)) return null
  return { httpMethod: "POST", isOfflineMode: false, auth: { type: "none" }, ...card.config(url, values) }
}
