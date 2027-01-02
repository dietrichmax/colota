/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { ACCURACY_MODES, API_TEMPLATE_NAMES, AUTH_TYPES, DAWARICH_MODES, HTTP_METHODS } from "@colota/shared"
import { OVERLAND_BATCH_MIN, OVERLAND_BATCH_MAX } from "../constants"
import { isEndpointAllowed } from "./settingsValidation"
import {
  TRACKING_PRESETS,
  API_TEMPLATES,
  type Settings,
  type AuthConfig,
  type FieldMap,
  type CustomField,
  type ApiTemplate,
  type ApiTemplateName,
  type SelectablePreset,
  type SyncPreset,
  type SyncCondition
} from "../types/global"
import { t } from "../i18n/t"
import type { TranslationKey } from "../i18n/options"
import { formatDuration, syncIntervalLabel } from "./dashboardState"
import { formatShortDistance } from "./geo"
import { parseGeofences, type ImportGeofence } from "./setupGeofences"
import { parseProfiles, type ImportProfile } from "./setupProfiles"
import { isAtLeast, isObject, isOneOf, isPositive, isText, wholeFromOne } from "./setupValues"

const SYNC_CONDITION_KEYS: Record<SyncCondition, TranslationKey> = {
  any: "trackingSync.condition.any",
  wifi_any: "trackingSync.condition.wifiAny",
  wifi_ssid: "trackingSync.condition.wifiSsid",
  vpn: "trackingSync.condition.vpn"
}

type FieldName<Key> = Key extends `setup.field.${infer Name}` ? Name : never

interface ParsedConfig {
  settings: Partial<Settings>
  auth: Partial<AuthConfig> | null
  geofences: ImportGeofence[]
  profiles: ImportProfile[]
}

export interface ConfigEntry {
  /** A stable id; `label` is display text and translates, so never compare it. */
  field: string
  label: string
  value: string
  category: "tracking" | "api" | "auth" | "geofence" | "profile"
}

export interface ValidationResult {
  valid: boolean
  config: ParsedConfig
  entries: ConfigEntry[]
  error?: string
}

export function detectPreset(settings: Partial<Settings>): SyncPreset {
  for (const [name, config] of Object.entries(TRACKING_PRESETS)) {
    if (
      settings.interval === config.interval &&
      settings.distance === config.distance &&
      settings.syncInterval === config.syncInterval &&
      settings.retryInterval === config.retryInterval
    ) {
      return name as SelectablePreset
    }
  }
  return "custom"
}

/** The host a setup link's endpoint sends to, or null when userinfo or a backslash would let parsers disagree on it. */
export function setupEndpointHost(endpoint: string): string | null {
  const authority = /^https?:\/\/([^/?#]*)/i.exec(endpoint)?.[1]
  if (!authority || /[@\\\s]/.test(authority)) return null
  return authority
}

function setupOrigin(endpoint: string): string | null {
  const host = setupEndpointHost(endpoint)?.toLowerCase()
  if (!host) return null
  return /^https:/i.test(endpoint) ? `https://${host.replace(/:443$/, "")}` : `http://${host.replace(/:80$/, "")}`
}

/** Compares scheme, host and port. */
export function isSameServer(a: string, b: string): boolean {
  const origin = setupOrigin(a)
  return origin !== null && origin === setupOrigin(b)
}

/** The entries of an object whose value is text. */
function textsOf(raw: unknown): Record<string, string> {
  const texts: Record<string, string> = {}
  if (!isObject(raw)) return texts
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") texts[key] = value
  }
  return texts
}

const yesNo = (value: boolean) => t(value ? "common.yes" : "common.no")

function countOf(fields: object) {
  const n = Object.keys(fields).length
  return { count: n, n }
}

function rejected(error: string): ValidationResult {
  return { valid: false, config: { settings: {}, auth: null, geofences: [], profiles: [] }, entries: [], error }
}

export function validateConfig(raw: unknown, currentTemplate?: ApiTemplateName): ValidationResult {
  if (!isObject(raw)) return rejected(t("setup.err.format"))

  const settings: Partial<Settings> = {}
  const auth: Partial<AuthConfig> = {}
  const entries: ConfigEntry[] = []
  const add = (category: ConfigEntry["category"], field: FieldName<TranslationKey>, value: string) =>
    entries.push({ field, label: t(`setup.field.${field}`), value, category })

  if (isText(raw.endpoint)) {
    // A link is written by someone else, so one rejected address rejects all of it rather than applying the rest.
    if (!isEndpointAllowed(raw.endpoint)) return rejected(t("setup.err.rejected", { reason: t("setup.err.scheme") }))
    if (!setupEndpointHost(raw.endpoint)) return rejected(t("setup.err.rejected", { reason: t("setup.err.host") }))
    settings.endpoint = raw.endpoint
    add("api", "endpoint", raw.endpoint)
  }

  // Whole seconds: the service uses its default for a stored decimal.
  if (isPositive(raw.interval)) {
    settings.interval = wholeFromOne(raw.interval)
    add("tracking", "interval", formatDuration(settings.interval))
  }
  if (isAtLeast(raw.distance, 0)) {
    settings.distance = raw.distance
    add("tracking", "distanceThreshold", formatShortDistance(raw.distance))
  }
  if (isAtLeast(raw.syncInterval, 0)) {
    settings.syncInterval = Math.floor(raw.syncInterval)
    add("tracking", "syncInterval", syncIntervalLabel(settings.syncInterval))
  }
  if (isAtLeast(raw.retryInterval, 1)) {
    settings.retryInterval = Math.floor(raw.retryInterval)
    add("tracking", "retryInterval", formatDuration(settings.retryInterval))
  }
  if (isPositive(raw.accuracyThreshold)) {
    settings.accuracyThreshold = raw.accuracyThreshold
    add("tracking", "accuracyThreshold", formatShortDistance(raw.accuracyThreshold))
  }
  if (typeof raw.filterInaccurateLocations === "boolean") {
    settings.filterInaccurateLocations = raw.filterInaccurateLocations
    add("tracking", "filterInaccurate", yesNo(raw.filterInaccurateLocations))
  }
  if (isOneOf(ACCURACY_MODES, raw.accuracyMode)) {
    settings.accuracyMode = raw.accuracyMode
    add("tracking", "accuracyMode", t(`trackingSync.accuracy.${raw.accuracyMode}`))
  }
  if (typeof raw.isOfflineMode === "boolean") {
    settings.isOfflineMode = raw.isOfflineMode
    add("tracking", "offlineMode", yesNo(raw.isOfflineMode))
  }
  if (typeof raw.syncCondition === "string") {
    settings.syncCondition = raw.syncCondition as SyncCondition
    const known = Object.prototype.hasOwnProperty.call(SYNC_CONDITION_KEYS, raw.syncCondition)
    add("tracking", "syncCondition", known ? t(SYNC_CONDITION_KEYS[settings.syncCondition]) : raw.syncCondition)
  }
  if (typeof raw.syncSsid === "string") {
    settings.syncSsid = raw.syncSsid
    add("tracking", "syncSSID", raw.syncSsid)
  }

  let template: ApiTemplate | null = null
  if (isOneOf(API_TEMPLATE_NAMES, raw.apiTemplate)) {
    settings.apiTemplate = raw.apiTemplate
    const named = raw.apiTemplate === "custom" ? null : API_TEMPLATES[raw.apiTemplate]
    // Like Request format, only a switch brings the template's fields and method; re-picking it keeps the user's edits.
    if (raw.apiTemplate !== currentTemplate) template = named
    add("api", "apiTemplate", named ? named.label : t("common.custom"))
  }

  if (isOneOf(HTTP_METHODS, raw.httpMethod)) settings.httpMethod = raw.httpMethod
  else if (template) settings.httpMethod = template.httpMethod ?? "POST"
  if (settings.httpMethod) add("api", "httpMethod", settings.httpMethod)

  if (isOneOf(DAWARICH_MODES, raw.dawarichMode)) {
    settings.dawarichMode = raw.dawarichMode
    add("api", "dawarichMode", t(`requestFormat.dawarich.${raw.dawarichMode}`))
  } else if (settings.apiTemplate && settings.apiTemplate !== currentTemplate && settings.apiTemplate !== "dawarich") {
    settings.dawarichMode = "single"
  }

  if (isAtLeast(raw.overlandBatchSize, OVERLAND_BATCH_MIN) && raw.overlandBatchSize <= OVERLAND_BATCH_MAX) {
    settings.overlandBatchSize = Math.floor(raw.overlandBatchSize)
    add("api", "overlandBatchSize", String(settings.overlandBatchSize))
  }
  if (typeof raw.sendInRegions === "boolean") {
    settings.sendInRegions = raw.sendInRegions
    add("api", "sendInRegions", yesNo(raw.sendInRegions))
  }
  if (typeof raw.sendTransitions === "boolean") {
    settings.sendTransitions = raw.sendTransitions
    add("api", "sendTransitions", yesNo(raw.sendTransitions))
  }

  const fieldMap = { ...template?.fieldMap, ...textsOf(raw.fieldMap) }
  if (Object.keys(fieldMap).length > 0) {
    settings.fieldMap = fieldMap as FieldMap
    add("api", "fieldMapping", t("setup.fields", countOf(fieldMap)))
  }

  const linkFields: CustomField[] = Array.isArray(raw.customFields)
    ? raw.customFields.filter((f: unknown) => isObject(f) && isText(f.key) && typeof f.value === "string")
    : []
  const templateFields: CustomField[] = !template
    ? []
    : template.name === "dawarich" && settings.dawarichMode === "batch"
      ? [{ key: "device_id", value: "colota" }]
      : template.customFields
  const customFields = [
    ...templateFields.map((f) => linkFields.find((l) => l.key === f.key) ?? { ...f }),
    ...linkFields.filter((l) => !templateFields.some((f) => f.key === l.key))
  ]
  if (customFields.length > 0) {
    settings.customFields = customFields
    add("api", "customFields", t("setup.fields", countOf(customFields)))
  }

  if (isObject(raw.auth)) {
    const { type, username, password, bearerToken } = raw.auth
    if (isOneOf(AUTH_TYPES, type)) {
      auth.authType = type
      add("auth", "authType", t(`auth.${type}`))
    }
    if (isText(username)) {
      auth.username = username
      add("auth", "username", username)
    }
    if (isText(password)) {
      auth.password = password
      add("auth", "password", "•".repeat(8))
    }
    if (isText(bearerToken)) {
      auth.bearerToken = bearerToken
      const masked =
        bearerToken.length > 8
          ? bearerToken.slice(0, 4) + "•".repeat(4) + bearerToken.slice(-4)
          : "•".repeat(bearerToken.length)
      add("auth", "bearerToken", masked)
    }
  }

  const customHeaders = textsOf(raw.customHeaders)
  if (Object.keys(customHeaders).length > 0) {
    auth.customHeaders = customHeaders
    add("auth", "customHeaders", t("setup.headers", countOf(customHeaders)))
  }

  const geofences = parseGeofences(raw.geofences)
  for (const { name, radius } of geofences) {
    entries.push({ field: "geofence", label: name, value: formatShortDistance(radius), category: "geofence" })
  }
  const profiles = parseProfiles(raw.profiles)
  for (const { name, interval } of profiles) {
    entries.push({ field: "profile", label: name, value: formatDuration(interval), category: "profile" })
  }

  if (entries.length === 0) return rejected(t("setup.err.none"))
  const hasAuth = Object.keys(auth).length > 0
  return { valid: true, config: { settings, auth: hasAuth ? auth : null, geofences, profiles }, entries }
}
