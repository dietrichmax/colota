import { formatShortDistance } from "../geo"
import { validateConfig } from "../setupConfig"

const geofence = { name: "Home", lat: 48.1, lon: 11.5, radius: 50 }
const profile = { name: "Car", interval: 5, distance: 0, syncInterval: 60, condition: { type: "charging" } }

const shown = (raw: unknown) => validateConfig(raw).entries.map((entry) => [entry.field, entry.value])

describe("validateConfig", () => {
  it("shows every value it applies and never a password or a whole token", () => {
    const link = {
      endpoint: "https://example.com/api",
      interval: 10,
      distance: 5,
      syncInterval: 300,
      retryInterval: 30,
      accuracyThreshold: 50,
      filterInaccurateLocations: true,
      accuracyMode: "balanced",
      isOfflineMode: false,
      syncCondition: "wifi_ssid",
      syncSsid: "Attic",
      apiTemplate: "custom",
      httpMethod: "POST",
      dawarichMode: "single",
      overlandBatchSize: 60.5,
      sendInRegions: true,
      sendTransitions: false,
      fieldMap: { lat: "latitude" },
      customFields: [{ key: "tid", value: "AA" }],
      auth: { type: "basic", username: "max", password: "hunter2", bearerToken: "abcd1234efgh" },
      customHeaders: { "X-Key": "1" },
      geofences: [geofence],
      profiles: [profile]
    }
    const { config, entries } = validateConfig(link)

    expect(shown(link)).toEqual([
      ["endpoint", "https://example.com/api"],
      ["interval", "10 s"],
      ["distanceThreshold", formatShortDistance(5)],
      ["syncInterval", "5 min"],
      ["retryInterval", "30 s"],
      ["accuracyThreshold", formatShortDistance(50)],
      ["filterInaccurate", "Yes"],
      ["accuracyMode", "Lower accuracy"],
      ["offlineMode", "No"],
      ["syncCondition", "Specific Wi-Fi network"],
      ["syncSSID", "Attic"],
      ["apiTemplate", "Custom"],
      ["httpMethod", "POST"],
      ["dawarichMode", "Single point"],
      ["overlandBatchSize", "60"],
      ["sendInRegions", "Yes"],
      ["sendTransitions", "No"],
      ["fieldMapping", "1 field"],
      ["customFields", "1 field"],
      ["authType", "Basic auth"],
      ["username", "max"],
      ["password", "••••••••"],
      ["bearerToken", "abcd••••efgh"],
      ["customHeaders", "1 header"],
      ["geofence", formatShortDistance(50)],
      ["profile", "5 s"]
    ])
    const settingsShown = entries.filter(({ category }) => category === "tracking" || category === "api")
    expect(Object.keys(config.settings)).toHaveLength(settingsShown.length)
    expect(config.auth).toEqual({
      authType: "basic",
      username: "max",
      password: "hunter2",
      bearerToken: "abcd1234efgh",
      customHeaders: { "X-Key": "1" }
    })
  })

  it("hides a short token completely, since its first and last four characters would be all of it", () => {
    expect(shown({ auth: { bearerToken: "abcd1234" } })).toEqual([["bearerToken", "••••••••"]])
  })

  it.each([
    ["interval", ["10", 0, -1, null]],
    ["distance", ["10", -1, null]],
    ["syncInterval", ["10", -1, null]],
    ["retryInterval", ["10", 0.5, null]],
    ["accuracyThreshold", ["10", 0, null]],
    ["overlandBatchSize", ["60", 0, 100000]],
    ["isOfflineMode", ["true", 1, null]],
    ["filterInaccurateLocations", ["true", 1, null]],
    ["fieldMap", [null, "lat", { lat: 1 }]],
    ["customHeaders", [null, "a", { "X-Key": 1 }]],
    ["customFields", [null, {}, [null], [{ key: "", value: "a" }], [{ key: "a", value: 1 }]]],
    ["auth", [null, "basic", { type: "digest", username: "", password: 1 }]]
  ])("ignores a %s it can't use and keeps the rest of the link", (key, values) => {
    for (const value of values) {
      const { valid, config, entries } = validateConfig({ [key]: value, syncSsid: "Attic" })

      expect(valid).toBe(true)
      expect(config).toEqual({ settings: { syncSsid: "Attic" }, auth: null, geofences: [], profiles: [] })
      expect(entries).toHaveLength(1)
    }
  })

  it.each([{ name: "" }, { name: 1 }, { lat: "48.1" }, { lon: null }, { radius: 0 }, { radius: "50" }])(
    "drops a geofence with %j and keeps the others",
    (broken) => {
      const { geofences } = validateConfig({ geofences: [null, { ...geofence, ...broken }, geofence] }).config

      expect(geofences).toHaveLength(1)
    }
  )

  it("takes a geofence's switches only as booleans, so text can't stop the recording", () => {
    const [zone] = validateConfig({ geofences: [{ ...geofence, pauseTracking: "false", enabled: 0 }] }).config.geofences

    expect(zone).toMatchObject({ pauseTracking: false, enabled: true })
  })

  it.each([
    { name: "" },
    { interval: "5" },
    { distance: -1 },
    { syncInterval: -1 },
    { condition: null },
    { condition: { type: "speed_below" } },
    { condition: { type: "speed_above", speedThreshold: 0 } },
    { condition: { type: "bluetooth_device", bluetoothAddress: "AA:BB:CC:DD:EE:FF:00" } },
    { condition: { type: "bluetooth_device", bluetoothAddress: "00:AA:BB:CC:DD:EE:FF" } }
  ])("drops a profile with %j and keeps the others", (broken) => {
    const { profiles } = validateConfig({ profiles: [null, { ...profile, ...broken }, profile] }).config

    expect(profiles).toHaveLength(1)
  })

  it("gives a profile with a negative delay the delay a new one gets in the app", () => {
    const [usual] = validateConfig({ profiles: [profile] }).config.profiles
    const [negative] = validateConfig({
      profiles: [{ ...profile, activationDelay: -1, deactivationDelay: -1 }]
    }).config.profiles

    expect(negative).toEqual(usual)
  })
})
