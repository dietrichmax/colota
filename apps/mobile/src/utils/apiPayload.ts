import type { CustomField, FieldMap, Settings } from "../types/global"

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

const OPTIONAL_VALUES: [keyof FieldMap, string][] = [
  ["alt", "380"],
  ["vel", "5"],
  ["batt", "85"],
  ["bs", "2"],
  ["tst", "1739362800"],
  ["bear", "180.0"]
]

/** The request shown on Request format, for one example point. */
export function examplePayload(
  settings: Pick<
    Settings,
    "fieldMap" | "customFields" | "apiTemplate" | "httpMethod" | "dawarichMode" | "sendInRegions"
  >
): string {
  const { fieldMap, customFields, apiTemplate, httpMethod, dawarichMode, sendInRegions } = settings

  if (isOverlandFormat(apiTemplate, dawarichMode)) return overlandExample(customFields, sendInRegions)
  if (isTraccarJsonFormat(apiTemplate, httpMethod)) return traccarExample(customFields)

  const fields = [
    ...customFields.filter((f) => f.key).map((f) => [f.key, f.value]),
    [fieldMap.lat, "52.12345"],
    [fieldMap.lon, "-2.12345"],
    [fieldMap.acc, "15"],
    ...OPTIONAL_VALUES.filter(([key]) => fieldMap[key]).map(([key, value]) => [fieldMap[key], value])
  ]
  if (httpMethod === "GET") return `GET https://...?${fields.map(([name, value]) => `${name}=${value}`).join("&")}`

  const lines = fields.map(([name, value]) => `  "${name}": ${isNaN(Number(value)) ? `"${value}"` : value}`)
  if (sendInRegions) lines.push(`  "inregions": ["Home"]`)
  return `{\n${lines.join(",\n")}\n}`
}

function deviceIdOf(customFields: CustomField[], names: string[]): string {
  return customFields.find((f) => names.includes(f.key))?.value ?? "colota"
}

function overlandExample(customFields: CustomField[], inRegions: boolean): string {
  const feature = {
    type: "Feature",
    geometry: { type: "Point", coordinates: [-2.12345, 52.12345] },
    properties: {
      timestamp: EXAMPLE_TIME,
      horizontal_accuracy: 15,
      altitude: 380,
      speed: 5,
      course: 180,
      battery_level: 0.85,
      battery_state: "unplugged",
      ...(inRegions && { inregions: ["Home"] })
    }
  }
  const body = { locations: [feature], device_id: deviceIdOf(customFields, ["device_id", "tid", "id"]) }
  return JSON.stringify(body, null, 2)
}

function traccarExample(customFields: CustomField[]): string {
  const location = {
    timestamp: EXAMPLE_TIME,
    coords: { latitude: 52.12345, longitude: -2.12345, accuracy: 15, altitude: 380, speed: 5, heading: 180 },
    battery: { level: 0.85, is_charging: false }
  }
  return JSON.stringify({ location, device_id: deviceIdOf(customFields, ["id", "device_id"]) }, null, 2)
}
