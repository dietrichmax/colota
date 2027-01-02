import { API_TEMPLATES, ApiTemplateName, CustomField, DEFAULT_FIELD_MAP } from "../../types/global"
import { examplePayload, isOverlandFormat, isTraccarJsonFormat, supportsGeofenceReporting } from "../apiPayload"

describe("isTraccarJsonFormat", () => {
  it("is true only for traccar template with POST method", () => {
    expect(isTraccarJsonFormat("traccar", "POST")).toBe(true)
    expect(isTraccarJsonFormat("traccar", "GET")).toBe(false)
    expect(isTraccarJsonFormat("dawarich", "POST")).toBe(false)
    expect(isTraccarJsonFormat("custom", "POST")).toBe(false)
  })
})

describe("isOverlandFormat", () => {
  it("is true for dawarich template with batch mode", () => {
    expect(isOverlandFormat("dawarich", "batch")).toBe(true)
    expect(isOverlandFormat("dawarich", "single")).toBe(false)
  })

  it("is true for the overland template regardless of dawarichMode", () => {
    expect(isOverlandFormat("overland", "single")).toBe(true)
    expect(isOverlandFormat("overland", "batch")).toBe(true)
  })

  it("is false for unrelated templates", () => {
    expect(isOverlandFormat("traccar", "batch")).toBe(false)
    expect(isOverlandFormat("custom", "batch")).toBe(false)
    expect(isOverlandFormat("owntracks", "single")).toBe(false)
  })
})

describe("supportsGeofenceReporting", () => {
  it("matches the wire formats native reports geofences in", () => {
    expect(supportsGeofenceReporting("custom", "POST", "single")).toBe(true)
    expect(supportsGeofenceReporting("owntracks", "POST", "single")).toBe(true)
    expect(supportsGeofenceReporting("overland", "POST", "single")).toBe(true)
    expect(supportsGeofenceReporting("dawarich", "POST", "batch")).toBe(true)
  })

  it("is false where the request has no room for them", () => {
    expect(supportsGeofenceReporting("custom", "GET", "single")).toBe(false)
    expect(supportsGeofenceReporting("traccar", "POST", "single")).toBe(false)
    expect(supportsGeofenceReporting("traccar", "GET", "single")).toBe(false)
  })
})

describe("examplePayload", () => {
  const fieldsOf = (custom: Record<string, string>): CustomField[] =>
    Object.entries(custom).map(([key, value]) => ({ key, value }))

  const settingsOf = (apiTemplate: ApiTemplateName, customFields: CustomField[] = []) => ({
    apiTemplate,
    customFields,
    fieldMap: apiTemplate === "custom" ? DEFAULT_FIELD_MAP : API_TEMPLATES[apiTemplate].fieldMap,
    httpMethod: "POST" as const,
    dawarichMode: "single" as const,
    sendInRegions: false
  })

  it("sends the custom fields first, then the point under the mapped names", () => {
    const settings = {
      ...settingsOf("custom", [
        { key: "_type", value: "location" },
        { key: "", value: "no name yet" }
      ]),
      fieldMap: { ...DEFAULT_FIELD_MAP, lat: "latitude" }
    }

    expect(Object.entries(JSON.parse(examplePayload(settings)))).toEqual([
      ["_type", "location"],
      ["latitude", 52.12345],
      ["lon", -2.12345],
      ["acc", 15],
      ["alt", 380],
      ["vel", 5],
      ["batt", 85],
      ["bs", 1],
      ["tst", 1739365200],
      ["bear", 180]
    ])
  })

  it("keeps the value of a custom field a string, as the app sends it", () => {
    const custom = { id: "1234", tid: "", note: 'a "b"' }

    expect(JSON.parse(examplePayload(settingsOf("custom", fieldsOf(custom))))).toMatchObject(custom)
  })

  it("uses the default name for a value the field map has no name for, as the app does", () => {
    const settings = { ...settingsOf("custom"), fieldMap: { lat: "latitude", lon: "lon", acc: "acc" } }

    expect(JSON.parse(examplePayload(settings))).toMatchObject({ latitude: 52.12345, alt: 380, batt: 85 })
  })

  it("is an encoded query string under GET, without the geofences", () => {
    const settings = {
      ...settingsOf("custom", fieldsOf({ id: "my phone&x" })),
      httpMethod: "GET" as const,
      sendInRegions: true
    }

    expect(examplePayload(settings)).toBe(
      "GET https://...?id=my%20phone%26x&lat=52.12345&lon=-2.12345&acc=15&alt=380&vel=5&batt=85&bs=1&tst=1739365200&bear=180"
    )
  })

  it("names the geofence beside the point, and on the feature in an Overland batch", () => {
    expect(JSON.parse(examplePayload({ ...settingsOf("custom"), sendInRegions: true })).inregions).toEqual(["Home"])

    const batch = JSON.parse(examplePayload({ ...settingsOf("overland"), sendInRegions: true }))
    expect(batch.locations[0].properties.inregions).toEqual(["Home"])
    expect(batch).not.toHaveProperty("inregions")
  })

  it("is an Overland batch with the coordinates as [lon, lat] and the device on the envelope", () => {
    const body = JSON.parse(examplePayload(settingsOf("overland", fieldsOf({ device_id: "phone" }))))

    expect(body).toEqual({
      locations: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [-2.12345, 52.12345] },
          properties: {
            timestamp: "2025-02-12T13:00:00Z",
            horizontal_accuracy: 15,
            altitude: 380,
            speed: 5,
            course: 180,
            battery_level: 0.85,
            battery_state: "unplugged"
          }
        }
      ],
      device_id: "phone"
    })
  })

  it("is Traccar's JSON for a POST to Traccar", () => {
    const body = JSON.parse(examplePayload(settingsOf("traccar", fieldsOf({ id: "phone" }))))

    expect(body).toEqual({
      location: {
        timestamp: "2025-02-12T13:00:00Z",
        coords: { latitude: 52.12345, longitude: -2.12345, accuracy: 15, altitude: 380, speed: 5, heading: 180 },
        battery: { level: 0.85, is_charging: false }
      },
      device_id: "phone"
    })
  })

  it("is the same batch for Dawarich in batch mode", () => {
    const customFields = fieldsOf({ device_id: "phone" })

    expect(examplePayload({ ...settingsOf("dawarich", customFields), dawarichMode: "batch" })).toBe(
      examplePayload(settingsOf("overland", customFields))
    )
  })

  it("carries every custom field on the Overland envelope and none in Traccar's JSON", () => {
    const customFields = fieldsOf({ tid: "ab", token: "x" })

    expect(JSON.parse(examplePayload(settingsOf("overland", customFields)))).toMatchObject({ tid: "ab", token: "x" })
    expect(Object.keys(JSON.parse(examplePayload(settingsOf("traccar", customFields))))).toEqual([
      "location",
      "device_id"
    ])
  })

  it("takes the device from the same field as the app, whatever the order, and skips a blank one", () => {
    const deviceOf = (template: ApiTemplateName, custom: Record<string, string>) =>
      JSON.parse(examplePayload(settingsOf(template, fieldsOf(custom)))).device_id

    expect(deviceOf("overland", { id: "c", tid: "b", device_id: "a" })).toBe("a")
    expect(deviceOf("overland", { id: "c", tid: "b", device_id: " " })).toBe("b")
    expect(deviceOf("traccar", { device_id: "a", id: "c" })).toBe("c")
    expect(deviceOf("traccar", { device_id: "a", id: "" })).toBe("a")
  })

  it("calls the device colota while no custom field names it", () => {
    expect(JSON.parse(examplePayload(settingsOf("overland"))).device_id).toBe("colota")
    expect(JSON.parse(examplePayload(settingsOf("traccar"))).device_id).toBe("colota")
  })
})
