import type { FieldMap, Settings } from "../types/global"

/** Returns true when the active settings require Traccar JSON POST format. */
export function isTraccarJsonFormat(apiTemplate: string, httpMethod: string): boolean {
  return apiTemplate === "traccar" && httpMethod === "POST"
}

/** Returns true when the active settings require the Overland batch envelope. */
export function isOverlandFormat(apiTemplate: string, dawarichMode: string): boolean {
  return apiTemplate === "overland" || (apiTemplate === "dawarich" && dawarichMode === "batch")
}

/** Mirrors ServiceConfig.reportsGeofences and reportsTransitions: only a POST body or an Overland batch has a place for them. */
export function supportsGeofenceReporting(apiTemplate: string, httpMethod: string, dawarichMode: string): boolean {
  if (isOverlandFormat(apiTemplate, dawarichMode)) return true
  return httpMethod === "POST" && !isTraccarJsonFormat(apiTemplate, httpMethod)
}

const EXAMPLE_TIME = "2025-02-12T13:00:00Z"

const EXAMPLE_POINT: Record<keyof FieldMap, number> = {
  lat: 52.12345,
  lon: -2.12345,
  acc: 15,
  alt: 380,
  vel: 5,
  batt: 85,
  bs: 1,
  tst: Date.parse(EXAMPLE_TIME) / 1000,
  bear: 180
}

/** The request shown on Request format, for one example point. Mirrors PayloadBuilder. */
export function examplePayload(
  settings: Pick<
    Settings,
    "fieldMap" | "customFields" | "apiTemplate" | "httpMethod" | "dawarichMode" | "sendInRegions"
  >
): string {
  const { fieldMap, customFields, apiTemplate, httpMethod, dawarichMode, sendInRegions } = settings
  const custom = Object.fromEntries(customFields.filter((f) => f.key).map((f) => [f.key, f.value]))
  const inRegions = sendInRegions ? { inregions: ["Home"] } : {}

  if (isOverlandFormat(apiTemplate, dawarichMode)) return toJson(overlandBody(custom, inRegions))
  if (isTraccarJsonFormat(apiTemplate, httpMethod)) return toJson(traccarBody(custom))

  const mapped = Object.entries(EXAMPLE_POINT).map(([key, value]) => [fieldMap[key as keyof FieldMap] || key, value])
  const body: Record<string, string | number> = { ...custom, ...Object.fromEntries(mapped) }
  if (httpMethod === "GET") {
    const query = Object.entries(body).map(
      ([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`
    )
    return `GET https://...?${query.join("&")}`
  }
  return toJson({ ...body, ...inRegions })
}

const toJson = (body: object) => JSON.stringify(body, null, 2)

function overlandBody(custom: Record<string, string | undefined>, inRegions: object) {
  const { lat, lon, acc, alt, vel, batt, bear } = EXAMPLE_POINT
  const feature = {
    type: "Feature",
    geometry: { type: "Point", coordinates: [lon, lat] },
    properties: {
      timestamp: EXAMPLE_TIME,
      horizontal_accuracy: acc,
      altitude: alt,
      speed: vel,
      course: bear,
      battery_level: batt / 100,
      battery_state: "unplugged",
      ...inRegions
    }
  }
  const deviceId = [custom.device_id, custom.tid, custom.id].find((id) => id?.trim()) ?? "colota"
  return { locations: [feature], ...custom, device_id: deviceId }
}

function traccarBody(custom: Record<string, string | undefined>) {
  const { lat, lon, acc, alt, vel, batt, bear } = EXAMPLE_POINT
  const location = {
    timestamp: EXAMPLE_TIME,
    coords: { latitude: lat, longitude: lon, accuracy: acc, altitude: alt, speed: vel, heading: bear },
    battery: { level: batt / 100, is_charging: false }
  }
  return { location, device_id: custom.id?.trim() ? custom.id : (custom.device_id ?? "colota") }
}
