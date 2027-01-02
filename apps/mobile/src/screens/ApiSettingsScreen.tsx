/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState, useCallback, useEffect, useMemo, useRef } from "react"
import { Text, StyleSheet, View, ScrollView, Pressable } from "react-native"
import { RotateCcw, X } from "lucide-react-native"
import {
  FieldMap,
  DEFAULT_FIELD_MAP,
  CustomField,
  ApiTemplateName,
  API_TEMPLATES,
  HttpMethod,
  DawarichMode,
  Settings
} from "../types/global"
import { useTheme } from "../hooks/useTheme"
import { useAutoSave } from "../hooks/useAutoSave"
import { useTimeout } from "../hooks/useTimeout"
import { useTracking } from "../contexts/TrackingProvider"
import NativeLocationService from "../services/NativeLocationService"
import { fontSizes, fonts, lineHeights, type } from "../styles/typography"
import type { RootScreenProps } from "../types/navigation"
import {
  SectionTitle,
  FloatingSaveIndicator,
  Container,
  Divider,
  Card,
  ListItem,
  RadioRow,
  Button,
  TextField,
  IconButton,
  SettingRow,
  Toggle
} from "../components"
import { findDuplicates } from "../utils/settingsValidation"
import {
  buildTraccarJsonPayload,
  buildOverlandBatchPayload,
  isTraccarJsonFormat,
  isOverlandFormat,
  supportsGeofenceReporting
} from "../utils/apiPayload"
import { HIT_SLOP_LG, space, STATE_LAYER_ALPHA } from "../constants"
import { radius } from "@colota/shared"
import { useTranslation } from "../i18n/useTranslation"
import type { TranslationKey } from "../i18n/options"

type LocalCustomField = CustomField & { id: number }

/** The settings this screen edits, as they stand in its fields. */
type Draft = Pick<
  Settings,
  "fieldMap" | "apiTemplate" | "httpMethod" | "dawarichMode" | "sendInRegions" | "sendTransitions"
> & { customFields: LocalCustomField[] }

const HTTP_METHOD_OPTIONS: { value: HttpMethod; subKey: TranslationKey }[] = [
  { value: "POST", subKey: "requestFormat.method.post.sub" },
  { value: "GET", subKey: "requestFormat.method.get.sub" }
]

/** What "Modified" compares with and "Reset" goes back to. */
function referenceOf(template: ApiTemplateName): { fieldMap: FieldMap; customFields: CustomField[] } {
  return template === "custom" ? { fieldMap: DEFAULT_FIELD_MAP, customFields: [] } : API_TEMPLATES[template]
}

function duplicateNames(fieldMap: FieldMap, customFields: CustomField[]): Set<string> {
  const names = [...Object.values(fieldMap), ...customFields.map((f) => f.key)]
  return findDuplicates(names.map((name) => name.trim()).filter(Boolean))
}

/** The draft as it is stored, or null while a mapped field has no name or two share one. */
function storable(draft: Draft) {
  const fieldMap = Object.fromEntries(
    Object.entries(draft.fieldMap).map(([key, value]) => [key, value.trim()])
  ) as FieldMap
  if (Object.values(fieldMap).includes("") || duplicateNames(fieldMap, draft.customFields).size > 0) return null

  const customFields = draft.customFields
    .map((f) => ({ key: f.key.trim(), value: f.value.trim() }))
    .filter((f) => f.key)
  return { ...draft, fieldMap, customFields }
}

/**
 * Screen for configuring API field name mappings, backend templates,
 * and custom static fields.
 */
export function ApiSettingsScreen({ navigation, route }: RootScreenProps<"Request Format">) {
  const { settings, setSettings, restartTracking } = useTracking()
  const { colors } = useTheme()
  const { t } = useTranslation()

  const nextIdRef = useRef(0)
  const withIds = (fields: CustomField[]) => fields.map((f) => ({ ...f, id: nextIdRef.current++ }))

  const [draft, setDraft] = useState<Draft>(() => ({
    fieldMap: settings.fieldMap,
    customFields: withIds(settings.customFields),
    apiTemplate: settings.apiTemplate,
    httpMethod: settings.httpMethod,
    dawarichMode: settings.dawarichMode,
    sendInRegions: settings.sendInRegions,
    sendTransitions: settings.sendTransitions
  }))
  const { fieldMap, customFields, apiTemplate, httpMethod, dawarichMode } = draft
  const [copied, setCopied] = useState(false)
  const isInstantSync = settings.syncInterval === 0
  const isGetMethod = httpMethod === "GET"
  const batchDisabled = isInstantSync || isGetMethod
  const batchDisabledReason = isInstantSync
    ? t("requestFormat.dawarich.batch.needsInterval")
    : t("requestFormat.dawarich.batch.needsPost")
  const inRegionsAvailable = supportsGeofenceReporting(apiTemplate, httpMethod, dawarichMode)
  const inRegionsOn = inRegionsAvailable && draft.sendInRegions
  const transitionsOn = inRegionsAvailable && draft.sendTransitions
  const geofencesDisabledReason = isTraccarJsonFormat(apiTemplate, httpMethod)
    ? t("requestFormat.geofences.noTraccar")
    : t("requestFormat.geofences.needsPost")
  const inRegionsHint = inRegionsAvailable ? t("requestFormat.inRegions.hint") : geofencesDisabledReason
  const transitionsHint = inRegionsAvailable ? t("requestFormat.transitions.hint") : geofencesDisabledReason
  const copiedTimeout = useTimeout()
  const {
    saving,
    message: saveMessage,
    isError: saveIsError,
    debouncedSaveAndRestart,
    cancelDebouncedSave,
    immediateSaveAndRestart
  } = useAutoSave()

  const reference = referenceOf(apiTemplate)
  const isModified = (key: keyof FieldMap) => fieldMap[key] !== reference.fieldMap[key]
  const hasModifications = (Object.keys(reference.fieldMap) as Array<keyof FieldMap>).some(isModified)

  const duplicateFieldNames = useMemo(() => duplicateNames(fieldMap, customFields), [fieldMap, customFields])

  /** Example payload string showing all fields */
  const examplePayload = useMemo(() => {
    const isTraccarJson = isTraccarJsonFormat(apiTemplate, httpMethod)
    const isOverland = isOverlandFormat(apiTemplate, dawarichMode)

    if (isOverland) {
      const deviceId =
        customFields.find((f) => f.key === "device_id" || f.key === "tid" || f.key === "id")?.value ?? "colota"
      return JSON.stringify(
        buildOverlandBatchPayload({
          latitude: 52.12345,
          longitude: -2.12345,
          accuracy: 15,
          altitude: 380,
          speed: 5,
          course: 180,
          batteryLevel: 0.85,
          batteryState: "unplugged",
          deviceId,
          timestamp: "2025-02-12T13:00:00Z",
          inregions: inRegionsOn ? ["Home"] : undefined
        }),
        null,
        2
      )
    }

    if (isTraccarJson) {
      const deviceId = customFields.find((f) => f.key === "id" || f.key === "device_id")?.value ?? "colota"
      return JSON.stringify(
        buildTraccarJsonPayload({
          latitude: 52.12345,
          longitude: -2.12345,
          accuracy: 15,
          altitude: 380,
          speed: 5,
          heading: 180,
          batteryLevel: 0.85,
          isCharging: false,
          deviceId,
          timestamp: "2025-02-12T13:00:00Z"
        }),
        null,
        2
      )
    }

    const params: { key: string; value: string }[] = []

    // Custom static fields first
    customFields.forEach((f) => {
      if (f.key) params.push({ key: f.key, value: f.value })
    })

    // All mapped fields with realistic example values
    params.push({ key: fieldMap.lat, value: "52.12345" })
    params.push({ key: fieldMap.lon, value: "-2.12345" })
    params.push({ key: fieldMap.acc, value: "15" })
    if (fieldMap.alt) params.push({ key: fieldMap.alt, value: "380" })
    if (fieldMap.vel) params.push({ key: fieldMap.vel, value: "5" })
    if (fieldMap.batt) params.push({ key: fieldMap.batt, value: "85" })
    if (fieldMap.bs) params.push({ key: fieldMap.bs, value: "2" })
    if (fieldMap.tst) params.push({ key: fieldMap.tst, value: "1739362800" })
    if (fieldMap.bear) params.push({ key: fieldMap.bear, value: "180.0" })

    if (httpMethod === "GET") {
      const query = params.map((p) => `${p.key}=${p.value}`).join("&")
      return `GET https://...?${query}`
    }

    const entries = params.map((p) => `  "${p.key}": ${isNaN(Number(p.value)) ? `"${p.value}"` : p.value}`)
    if (inRegionsOn) entries.push(`  "inregions": ["Home"]`)
    return "{\n" + entries.join(",\n") + "\n}"
  }, [fieldMap, customFields, httpMethod, apiTemplate, dawarichMode, inRegionsOn])

  /** Applies an edit and saves the draft: a typed one after a pause, any other at once. */
  const change = (edit: Partial<Draft>, typed = false) => {
    // Onto the latest draft, so two edits before a render both stay on screen.
    setDraft((latest) => ({ ...latest, ...edit }))

    const stored = storable({ ...draft, ...edit })
    if (!stored) {
      if (typed) cancelDebouncedSave()
      return
    }
    const newSettings = { ...settings, ...stored }
    const save = typed ? debouncedSaveAndRestart : immediateSaveAndRestart
    save(
      () => setSettings(newSettings),
      () => restartTracking(newSettings)
    )
  }

  const handleTemplateChange = (template: ApiTemplateName) => {
    // Back to "single" on leaving Dawarich, or picking it again later would silently bring batch back.
    const nextMode = template === "dawarich" ? dawarichMode : "single"
    if (template === "custom") {
      change({ apiTemplate: template, dawarichMode: nextMode })
      return
    }

    const tmpl = API_TEMPLATES[template]
    change({
      apiTemplate: template,
      fieldMap: tmpl.fieldMap,
      customFields: withIds(tmpl.customFields),
      httpMethod: tmpl.httpMethod ?? "POST",
      dawarichMode: nextMode
    })
  }

  // The picker hands its choice back through the route. Cleared after use, or a later render would apply it again.
  useEffect(() => {
    const picked = route.params?.template
    if (!picked) return
    if (picked !== apiTemplate) handleTemplateChange(picked)
    navigation.setParams({ template: undefined })
  })

  const handleCustomFieldChange = (id: number, edit: Partial<CustomField>) => {
    change(
      {
        customFields: customFields.map((f) => (f.id === id ? { ...f, ...edit } : f)),
        // Another value still fits the template, another key doesn't.
        ...(edit.key !== undefined && { apiTemplate: "custom" })
      },
      true
    )
  }

  const addCustomField = () => {
    const [added] = withIds([{ key: "", value: "" }])
    setDraft((latest) => ({ ...latest, customFields: [...latest.customFields, added] }))
  }

  const handleHttpMethodChange = (method: HttpMethod) => {
    // Batch needs POST.
    change({ httpMethod: method, dawarichMode: method === "GET" ? "single" : dawarichMode })
  }

  const handleDawarichModeChange = (mode: DawarichMode) => {
    // Swaps the mode's default custom field for the other's, unless the user edited the list.
    const [oldKey, newField] =
      mode === "batch"
        ? ["_type", { key: "device_id", value: "colota" }]
        : ["device_id", { key: "_type", value: "location" }]
    const untouched = customFields.length === 1 && customFields[0].key === oldKey
    change({ dawarichMode: mode, customFields: untouched ? withIds([newField]) : customFields })
  }

  const handleCopyPayload = useCallback(async () => {
    try {
      await NativeLocationService.copyToClipboard(examplePayload, "API Payload")
      setCopied(true)
      copiedTimeout.set(() => setCopied(false), 2000)
    } catch {
      // Copy failed — no action needed
    }
  }, [examplePayload, copiedTimeout])

  return (
    <Container>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>{t("requestFormat.intro")}</Text>
        </View>

        {/* Template Selector */}
        <View style={styles.section}>
          <SectionTitle>{t("screen.backendTemplate")}</SectionTitle>
          <Card rows>
            <ListItem
              testID="nav-backend-template"
              label={apiTemplate === "custom" ? t("common.custom") : API_TEMPLATES[apiTemplate].label}
              sub={t(
                apiTemplate === "custom" ? "template.custom.description" : API_TEMPLATES[apiTemplate].descriptionKey
              )}
              onPress={() => navigation.navigate("Backend Template", { selected: apiTemplate })}
            />
          </Card>
        </View>

        {/* HTTP Method Selector */}
        {/* Overland template is POST-only by spec; no need to expose the choice */}
        {apiTemplate !== "overland" && (
          <View style={styles.section}>
            <SectionTitle>{t("requestFormat.section.httpMethod")}</SectionTitle>
            <View accessibilityRole="radiogroup" style={styles.radioGroup}>
              {HTTP_METHOD_OPTIONS.map(({ value, subKey }) => (
                <RadioRow
                  key={value}
                  testID={`http-method-${value.toLowerCase()}`}
                  label={value}
                  sub={t(subKey)}
                  selected={httpMethod === value}
                  onPress={() => handleHttpMethodChange(value)}
                />
              ))}
            </View>
          </View>
        )}

        {/* Dawarich Mode Selector (Dawarich template only) */}
        {apiTemplate === "dawarich" && (
          <View style={styles.section}>
            <SectionTitle>{t("requestFormat.section.dawarichMode")}</SectionTitle>
            <View accessibilityRole="radiogroup" style={styles.radioGroup}>
              <RadioRow
                testID="dawarich-mode-single"
                label={t("requestFormat.dawarich.single")}
                sub={t("requestFormat.dawarich.single.sub")}
                selected={dawarichMode === "single"}
                onPress={() => handleDawarichModeChange("single")}
              />
              <RadioRow
                testID="dawarich-mode-batch"
                label={t("requestFormat.dawarich.batch")}
                sub={batchDisabled ? batchDisabledReason : t("requestFormat.dawarich.batch.sub")}
                disabled={batchDisabled}
                selected={dawarichMode === "batch"}
                onPress={() => handleDawarichModeChange("batch")}
              />
            </View>
            <Text style={[styles.templateHint, { color: colors.textSecondary }]}>
              {dawarichMode === "batch"
                ? t("requestFormat.dawarich.endpoint", { url: API_TEMPLATES.dawarich.batchEndpointExample })
                : t("requestFormat.dawarich.endpoint", { url: API_TEMPLATES.dawarich.endpointExample })}
            </Text>
          </View>
        )}

        {/* Field Mapping Section */}
        <View style={styles.fieldsSection}>
          <View style={styles.sectionHeader}>
            <SectionTitle>{t("requestFormat.section.fieldMappings")}</SectionTitle>
            {hasModifications && (
              <Pressable
                onPress={() => change({ fieldMap: reference.fieldMap, customFields: withIds(reference.customFields) })}
                hitSlop={HIT_SLOP_LG}
                accessibilityRole="button"
                android_ripple={{ color: colors.primaryDark + STATE_LAYER_ALPHA, borderless: true }}
                style={styles.resetAllButton}
              >
                <Text style={[styles.resetAllText, { color: colors.primaryDark }]}>{t("requestFormat.resetAll")}</Text>
              </Pressable>
            )}
          </View>

          <View style={[styles.fieldsCard, { backgroundColor: colors.card }]}>
            {(Object.keys(DEFAULT_FIELD_MAP) as Array<keyof FieldMap>).map((key, index) => {
              const isFieldModified = isModified(key)
              const fieldValue = fieldMap[key]?.trim()
              const isDuplicate = fieldValue != null && duplicateFieldNames.has(fieldValue)
              return (
                <View key={key}>
                  {/* Two-column layout */}
                  <View style={styles.fieldRow}>
                    {/* Left: Key info */}
                    <View style={styles.keyColumn}>
                      <View style={styles.keyHeader}>
                        <Text style={[styles.fieldLabel, { color: colors.text }]}>{key.toUpperCase()}</Text>
                        {isFieldModified && (
                          <View style={[styles.modifiedBadge, { backgroundColor: colors.primary }]}>
                            <Text style={[styles.modifiedText, { color: colors.textOnPrimary }]}>
                              {t("requestFormat.modified")}
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text style={[styles.fieldDescription, { color: colors.textSecondary }]} numberOfLines={1}>
                        {t(`requestFormat.field.${key}`)}
                      </Text>
                    </View>

                    {/* Right: Value input */}
                    <View style={styles.valueColumn}>
                      <View style={styles.inputRow}>
                        <TextField
                          accessibilityLabel={key}
                          testID={`field-${key}`}
                          style={styles.fieldInput}
                          mono
                          error={fieldValue === "" ? t("requestFormat.emptyField") : isDuplicate}
                          value={fieldMap[key]}
                          onChangeText={(text) =>
                            change({ fieldMap: { ...fieldMap, [key]: text }, apiTemplate: "custom" }, true)
                          }
                          placeholder={reference.fieldMap[key]}
                          autoCapitalize="none"
                          autoCorrect={false}
                        />
                        {isFieldModified && (
                          <IconButton
                            icon={RotateCcw}
                            testID={`reset-${key}`}
                            accessibilityLabel={t("requestFormat.resetField", { key })}
                            onPress={() => change({ fieldMap: { ...fieldMap, [key]: reference.fieldMap[key] } })}
                          />
                        )}
                      </View>
                    </View>
                  </View>

                  {index < Object.keys(DEFAULT_FIELD_MAP).length - 1 && <Divider />}
                </View>
              )
            })}
          </View>
        </View>

        {/* Custom Fields Section */}
        <View style={styles.fieldsSection}>
          <View style={styles.sectionHeader}>
            <SectionTitle>{t("requestFormat.section.customFields")}</SectionTitle>
          </View>

          <View style={[styles.fieldsCard, { backgroundColor: colors.card }]}>
            {customFields.length === 0 ? (
              <Text style={[styles.emptyHint, { color: colors.textSecondary }]}>{t("requestFormat.custom.empty")}</Text>
            ) : (
              customFields.map((field, index) => {
                const isDuplicate = duplicateFieldNames.has(field.key.trim())
                return (
                  <View key={field.id}>
                    <View style={styles.customFieldRow}>
                      <TextField
                        accessibilityLabel={t("requestFormat.custom.keyLabel")}
                        testID={`custom-key-${field.id}`}
                        style={styles.customFieldInput}
                        mono
                        error={isDuplicate}
                        value={field.key}
                        onChangeText={(text) => handleCustomFieldChange(field.id, { key: text })}
                        placeholder={t("requestFormat.custom.keyPlaceholder")}
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                      <TextField
                        accessibilityLabel={t("requestFormat.custom.valueLabel")}
                        testID={`custom-value-${field.id}`}
                        style={styles.customFieldInput}
                        mono
                        value={field.value}
                        onChangeText={(text) => handleCustomFieldChange(field.id, { value: text })}
                        placeholder={t("requestFormat.custom.valuePlaceholder")}
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                      <IconButton
                        icon={X}
                        tone="danger"
                        testID={`remove-custom-${field.id}`}
                        accessibilityLabel={t("requestFormat.custom.remove")}
                        onPress={() =>
                          change({ customFields: customFields.filter((f) => f.id !== field.id), apiTemplate: "custom" })
                        }
                      />
                    </View>
                    {index < customFields.length - 1 && <Divider />}
                  </View>
                )
              })
            )}

            <Button title={t("requestFormat.custom.add")} onPress={addCustomField} variant="secondary" />
          </View>
        </View>

        {/* Duplicate field warning */}
        {duplicateFieldNames.size > 0 && (
          <View
            style={[styles.warningBanner, { backgroundColor: colors.error + "15", borderColor: colors.error + "40" }]}
          >
            <Text style={[styles.warningText, { color: colors.error }]}>
              {t("requestFormat.duplicates", { names: [...duplicateFieldNames].join(", ") })}
            </Text>
          </View>
        )}

        <View style={styles.section}>
          <SectionTitle>{t("requestFormat.section.geofences")}</SectionTitle>
          <Card rows>
            <SettingRow label={t("requestFormat.inRegions")} hint={inRegionsHint} disabled={!inRegionsAvailable}>
              <Toggle
                accessibilityLabel={t("requestFormat.inRegions")}
                value={inRegionsOn}
                disabled={!inRegionsAvailable}
                onValueChange={(value) => change({ sendInRegions: value })}
                testID="inregions-toggle"
              />
            </SettingRow>
            <SettingRow label={t("requestFormat.transitions")} hint={transitionsHint} disabled={!inRegionsAvailable}>
              <Toggle
                accessibilityLabel={t("requestFormat.transitions")}
                value={transitionsOn}
                disabled={!inRegionsAvailable}
                onValueChange={(value) => change({ sendTransitions: value })}
                testID="transitions-toggle"
              />
            </SettingRow>
          </Card>
        </View>

        {/* Example payload preview */}
        <View style={styles.exampleSection}>
          <SectionTitle>
            {isGetMethod ? t("requestFormat.section.exampleRequest") : t("requestFormat.section.examplePayload")}
          </SectionTitle>
          <View
            style={[
              styles.exampleCard,
              {
                backgroundColor: colors.backgroundElevated,
                borderColor: colors.border
              }
            ]}
          >
            <Text style={[styles.exampleCode, { color: colors.textSecondary }]}>{examplePayload}</Text>
            <Pressable
              onPress={handleCopyPayload}
              hitSlop={HIT_SLOP_LG}
              accessibilityRole="button"
              android_ripple={{ color: colors.primaryDark + STATE_LAYER_ALPHA, borderless: true }}
              style={styles.copyButton}
            >
              <Text style={[styles.copyButtonText, { color: copied ? colors.success : colors.primaryDark }]}>
                {copied ? t("requestFormat.copied") : t("requestFormat.copy")}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Footer */}
        <View style={styles.footer}>
          <Text style={[styles.footerText, { color: colors.textLight }]}>{t("requestFormat.footer")}</Text>
        </View>
      </ScrollView>

      {/* Floating Save Indicator */}
      <FloatingSaveIndicator saving={saving} message={saveMessage} isError={saveIsError} />
    </Container>
  )
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: space.lg,
    paddingBottom: space.xxl
  },
  header: {
    marginTop: space.xl,
    marginBottom: space.xl
  },
  subtitle: {
    fontSize: fontSizes.body,
    lineHeight: lineHeights.body
  },
  section: {
    marginBottom: space.xl
  },
  // Every control pays its own top padding, so the gap under a SectionTitle has to be measured to the
  // text rather than to the box. A chip pays space.sm and lands at 20; a row pays space.lg and would
  // land at 28. Pulling up space.sm puts the row text at 20 too, with the ripple still clear of the title.
  radioGroup: {
    marginTop: -space.sm
  },
  templateHint: {
    fontSize: fontSizes.caption,
    marginTop: space.sm
  },
  fieldsSection: {
    marginBottom: space.xl
  },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center"
  },
  resetAllButton: {
    paddingVertical: space.xs,
    paddingHorizontal: space.sm
  },
  resetAllText: {
    fontSize: fontSizes.label,
    ...fonts.semiBold
  },
  fieldsCard: {
    padding: space.md,
    borderRadius: radius.md
  },
  fieldRow: {
    flexDirection: "row",
    paddingVertical: space.md,
    gap: space.md
  },
  keyColumn: {
    flex: 1,
    justifyContent: "center"
  },
  keyHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    marginBottom: space.xxs
  },
  fieldLabel: {
    fontSize: fontSizes.description,
    ...fonts.bold
  },
  modifiedBadge: {
    paddingHorizontal: space.sm,
    paddingVertical: space.xxs,
    borderRadius: radius.xs
  },
  modifiedText: {
    fontSize: fontSizes.micro,
    ...fonts.bold
  },
  fieldDescription: {
    fontSize: fontSizes.small,
    lineHeight: lineHeights.small
  },
  valueColumn: {
    flex: 1,
    justifyContent: "center"
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm
  },
  fieldInput: {
    flex: 1
  },
  customFieldRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.sm
  },
  customFieldInput: {
    flex: 1
  },
  emptyHint: {
    fontSize: fontSizes.description,
    textAlign: "center",
    paddingVertical: space.sm
  },
  warningBanner: {
    padding: space.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    marginBottom: space.xl
  },
  warningText: {
    fontSize: fontSizes.caption,
    lineHeight: lineHeights.caption
  },
  exampleSection: {
    marginBottom: space.xl
  },
  copyButton: {
    alignSelf: "flex-end",
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    marginTop: space.sm
  },
  copyButtonText: {
    fontSize: fontSizes.label,
    ...fonts.semiBold
  },
  exampleCard: {
    padding: space.lg,
    borderRadius: radius.sm
  },
  exampleCode: {
    ...type.mono
  },
  footer: {
    paddingVertical: space.lg,
    alignItems: "center"
  },
  footerText: {
    fontSize: fontSizes.small,
    textAlign: "center"
  }
})
