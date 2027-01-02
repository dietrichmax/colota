/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useState, useEffect } from "react"
import { Text, StyleSheet, View, AppState } from "react-native"
import { UserRoundPen } from "lucide-react-native"
import {
  Settings,
  TRACKING_PRESETS,
  SelectablePreset,
  SyncCondition,
  AccuracyMode,
  SavedTrackingProfile
} from "../../../types/global"
import { fonts, fontSizes, lineHeights } from "../../../styles/typography"
import { OVERLAND_BATCH_MAX, OVERLAND_BATCH_MIN, SAVE_SUCCESS_DISPLAY_MS, size, space } from "../../../constants"
import {
  Button,
  Card,
  Divider,
  FieldMessage,
  NumericInput,
  RadioRow,
  SectionTitle,
  SettingRow,
  StateLine,
  TextField,
  Toggle
} from "../../index"
import { SyncIntervalPicker } from "./SyncIntervalPicker"
import { useTheme } from "../../../hooks/useTheme"
import { useTimeout } from "../../../hooks/useTimeout"
import { shortDistanceUnit, inputToMeters, metersToInput } from "../../../utils/geo"
import { syncSummary, trackingSummary } from "../../../utils/dashboardState"
import { recordingPhrase } from "../../../utils/profileRow"
import { parseWholeNumber, wholeNumberError } from "../../../utils/settingsValidation"
import { isOverlandFormat } from "../../../utils/apiPayload"
import NativeLocationService from "../../../services/NativeLocationService"
import { useTranslation } from "../../../i18n/useTranslation"
import type { TranslationKey } from "../../../i18n/options"

interface SyncStrategySettingsProps {
  settings: Settings
  onSettingsChange: (newSettings: Settings) => void
  onDebouncedSave: (newSettings: Settings) => void
  onImmediateSave: (newSettings: Settings) => void
  /** The profile in force, whose values the Recording, Sync interval and Accuracy filter groups then show as overridden. */
  activeProfile?: SavedTrackingProfile | null
}

type NumericKey = "interval" | "distance" | "accuracyThreshold"
type InputKey = NumericKey | "overlandBatchSize"

const NUMERIC_MIN: Record<NumericKey, number> = { interval: 1, distance: 0, accuracyThreshold: 1 }

const ACCURACY_MODE_OPTIONS: { value: AccuracyMode; labelKey: TranslationKey; subKey: TranslationKey }[] = [
  { value: "high", labelKey: "trackingSync.accuracy.high", subKey: "trackingSync.accuracy.high.sub" },
  { value: "balanced", labelKey: "trackingSync.accuracy.balanced", subKey: "trackingSync.accuracy.balanced.sub" }
]

const SYNC_CONDITION_OPTIONS: { value: SyncCondition; labelKey: TranslationKey; subKey: TranslationKey }[] = [
  { value: "any", labelKey: "trackingSync.condition.any", subKey: "trackingSync.condition.any.sub" },
  { value: "wifi_any", labelKey: "trackingSync.condition.wifiAny", subKey: "trackingSync.condition.wifiAny.sub" },
  { value: "wifi_ssid", labelKey: "trackingSync.condition.wifiSsid", subKey: "trackingSync.condition.wifiSsid.sub" },
  { value: "vpn", labelKey: "trackingSync.condition.vpn", subKey: "trackingSync.condition.vpn.sub" }
]

function ProfileOverride({ name, clause, testID }: { name: string; clause: string; testID: string }) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  return (
    <>
      <StateLine
        icon={UserRoundPen}
        iconColor={colors.success}
        label={t("trackingSync.profileActive", { name })}
        caption={t("trackingSync.inForce", { clause })}
        testID={testID}
      />
      <Divider tight />
    </>
  )
}

export function SyncStrategySettings({
  settings,
  onSettingsChange,
  onDebouncedSave,
  onImmediateSave,
  activeProfile = null
}: SyncStrategySettingsProps) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const unit = shortDistanceUnit()
  const [inputs, setInputs] = useState({
    interval: settings.interval.toString(),
    distance: metersToInput(settings.distance).toString(),
    accuracyThreshold: metersToInput(settings.accuracyThreshold).toString(),
    overlandBatchSize: settings.overlandBatchSize.toString()
  })
  const [clampMessage, setClampMessage] = useState<{ key: InputKey; text: string } | null>(null)
  const clampTimer = useTimeout()
  const showOverlandBatchSize = isOverlandFormat(settings.apiTemplate, settings.dawarichMode)
  const [currentSsid, setCurrentSsid] = useState("")

  useEffect(() => {
    if (settings.syncCondition !== "wifi_ssid") return

    const fetchSsid = () =>
      NativeLocationService.getCurrentSsid()
        .then(setCurrentSsid)
        .catch(() => {})
    fetchSsid()

    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") fetchSsid()
    })
    return () => sub.remove()
  }, [settings.syncCondition])

  // A preset press rewrites the fields; a keystroke that already means the stored value keeps its text.
  useEffect(() => {
    const keep = (text: string, shown: number) => (parseWholeNumber(text) === shown ? text : shown.toString())
    setInputs((texts) => ({
      interval: keep(texts.interval, settings.interval),
      distance: keep(texts.distance, metersToInput(settings.distance)),
      accuracyThreshold: keep(texts.accuracyThreshold, metersToInput(settings.accuracyThreshold)),
      overlandBatchSize: keep(texts.overlandBatchSize, settings.overlandBatchSize)
    }))
  }, [settings.interval, settings.distance, settings.accuracyThreshold, settings.overlandBatchSize])

  const save = (patch: Partial<Settings>, write = onImmediateSave) => {
    const next = { ...settings, ...patch }
    onSettingsChange(next)
    write(next)
  }

  const noteClamp = (key: InputKey, text: string) => {
    setClampMessage({ key, text })
    clampTimer.set(() => setClampMessage(null), SAVE_SUCCESS_DISPLAY_MS)
  }
  const clampNote = (key: InputKey) => (clampMessage?.key === key ? clampMessage.text : undefined)

  const setInput = (key: InputKey, text: string) => setInputs((texts) => ({ ...texts, [key]: text }))
  const unitOf = (key: NumericKey) => (key === "interval" ? t("unit.s") : unit)
  const toStored = (key: NumericKey, value: number) => (key === "interval" ? value : inputToMeters(value))

  const handleNumericChange = (key: NumericKey, value: string) => {
    setInput(key, value)
    setClampMessage(null)
    const num = parseWholeNumber(value)
    if (num === null || num < NUMERIC_MIN[key]) return
    save({ [key]: toStored(key, num) }, onDebouncedSave)
  }

  const handleNumericBlur = (key: NumericKey) => {
    const min = NUMERIC_MIN[key]
    const num = parseWholeNumber(inputs[key])
    if (num !== null && num >= min) return
    setInput(key, min.toString())
    noteClamp(key, t("validation.setTo", { value: min, unit: unitOf(key) }))
    save({ [key]: toStored(key, min) })
  }

  const numericProps = (key: NumericKey) => ({
    value: inputs[key],
    onChange: (text: string) => handleNumericChange(key, text),
    onBlur: () => handleNumericBlur(key),
    unit: unitOf(key),
    error: wholeNumberError(inputs[key], NUMERIC_MIN[key], unitOf(key)),
    message: clampNote(key)
  })

  const isCustomPreset = settings.syncPreset === "custom"

  const handlePresetSelect = (preset: SelectablePreset) => {
    const { interval, distance, syncInterval, retryInterval } = TRACKING_PRESETS[preset]
    save({
      syncPreset: preset,
      interval,
      distance,
      ...(settings.isOfflineMode ? {} : { syncInterval, retryInterval })
    })
  }

  // A preset owns the sync interval, so changing it is Custom; nothing else on the screen flips the preset.
  const handleSyncIntervalChange = (seconds: number, write = onImmediateSave) =>
    save({ syncInterval: seconds, syncPreset: "custom" }, write)

  const handleBatchChange = (value: string) => {
    setInput("overlandBatchSize", value)
    setClampMessage(null)
    const num = parseWholeNumber(value)
    if (num === null || num < OVERLAND_BATCH_MIN || num > OVERLAND_BATCH_MAX) return
    save({ overlandBatchSize: num }, onDebouncedSave)
  }

  const handleBatchBlur = () => {
    const num = parseWholeNumber(inputs.overlandBatchSize) ?? 0
    const clamped = Math.min(Math.max(num, OVERLAND_BATCH_MIN), OVERLAND_BATCH_MAX)
    if (clamped === num) return
    setInput("overlandBatchSize", clamped.toString())
    noteClamp("overlandBatchSize", t("trackingSync.batch.setTo", { count: clamped, n: clamped }))
    save({ overlandBatchSize: clamped })
  }

  const batchError = (() => {
    if (inputs.overlandBatchSize === "") return undefined
    const num = parseWholeNumber(inputs.overlandBatchSize)
    if (num === null) return t("validation.wholeNumber")
    if (num < OVERLAND_BATCH_MIN || num > OVERLAND_BATCH_MAX)
      return t("trackingSync.batch.range", { min: OVERLAND_BATCH_MIN, max: OVERLAND_BATCH_MAX })
    return undefined
  })()

  const presetSub = (preset: SelectablePreset) => {
    const config = TRACKING_PRESETS[preset]
    return `${trackingSummary(config.interval, config.distance, config.syncInterval, settings.isOfflineMode)} · ${t(config.costKey)}`
  }

  const thresholdShown = `${metersToInput(settings.accuracyThreshold)} ${unit}`
  const filterHint = settings.filterInaccurateLocations
    ? t("trackingSync.filter.on", { threshold: thresholdShown })
    : t("trackingSync.filter.off", { threshold: thresholdShown })

  const ssidTyped = settings.syncSsid
  const offerCurrentSsid = currentSsid !== "" && currentSsid.toLowerCase() !== ssidTyped.toLowerCase()

  return (
    <View>
      <Text style={[styles.intro, { color: colors.textSecondary }]}>{t("trackingSync.intro")}</Text>

      <SectionTitle>{t("trackingSync.section.recording")}</SectionTitle>
      <Card rows>
        {activeProfile && (
          <ProfileOverride
            name={activeProfile.name}
            clause={recordingPhrase(activeProfile)}
            testID="profile-override-recording"
          />
        )}
        <View accessibilityRole="radiogroup" style={!activeProfile && styles.group}>
          {(Object.keys(TRACKING_PRESETS) as SelectablePreset[]).map((preset) => (
            <RadioRow
              key={preset}
              testID={`preset-${preset}`}
              label={t(TRACKING_PRESETS[preset].labelKey)}
              sub={presetSub(preset)}
              selected={settings.syncPreset === preset}
              onPress={() => handlePresetSelect(preset)}
            />
          ))}
          <RadioRow
            testID="preset-custom"
            label={t("common.custom")}
            sub={
              isCustomPreset
                ? trackingSummary(settings.interval, settings.distance, settings.syncInterval, settings.isOfflineMode)
                : t("trackingSync.custom.sub")
            }
            selected={isCustomPreset}
            onPress={() => save({ syncPreset: "custom" })}
          />

          {isCustomPreset && (
            <View style={styles.reveal}>
              <NumericInput
                label={t("trackingSync.interval")}
                placeholder="30"
                hint={t("trackingSync.interval.hint")}
                {...numericProps("interval")}
              />

              <NumericInput
                label={t("trackingSync.distance")}
                placeholder="2"
                hint={t("trackingSync.distance.hint")}
                {...numericProps("distance")}
              />
            </View>
          )}
        </View>
      </Card>

      {!settings.isOfflineMode && (
        <>
          <SectionTitle style={styles.groupTop}>{t("trackingSync.section.syncInterval")}</SectionTitle>
          <Card rows>
            {activeProfile && (
              <ProfileOverride
                name={activeProfile.name}
                clause={syncSummary(activeProfile.syncInterval)}
                testID="profile-override-sync"
              />
            )}
            <SyncIntervalPicker
              pullUp={!activeProfile}
              value={settings.syncInterval}
              onSelect={handleSyncIntervalChange}
              onChange={(seconds) => handleSyncIntervalChange(seconds, onDebouncedSave)}
              onClamp={handleSyncIntervalChange}
            />

            {showOverlandBatchSize && (
              <>
                <Divider tight />
                <View style={styles.batch}>
                  <NumericInput
                    label={t("trackingSync.batch")}
                    value={inputs.overlandBatchSize}
                    onChange={handleBatchChange}
                    onBlur={handleBatchBlur}
                    unit={t("unit.points")}
                    placeholder="50"
                    hint={t("trackingSync.batch.hint", { min: OVERLAND_BATCH_MIN, max: OVERLAND_BATCH_MAX })}
                    error={batchError}
                    message={clampNote("overlandBatchSize")}
                  />
                </View>
              </>
            )}
          </Card>

          <SectionTitle style={styles.groupTop}>{t("trackingSync.section.syncOn")}</SectionTitle>
          <Card rows>
            <View accessibilityRole="radiogroup" style={styles.group}>
              {SYNC_CONDITION_OPTIONS.map(({ value, labelKey, subKey }) => (
                <React.Fragment key={value}>
                  <RadioRow
                    testID={`sync-condition-${value}`}
                    label={t(labelKey)}
                    sub={t(subKey)}
                    selected={settings.syncCondition === value}
                    onPress={() => save({ syncCondition: value })}
                  />
                  {/* Belongs to its own row, not to the end of the group: VPN sits below it. */}
                  {value === "wifi_ssid" && settings.syncCondition === "wifi_ssid" && (
                    <View style={[styles.reveal, offerCurrentSsid ? styles.revealButtonTail : styles.revealTail]}>
                      <TextField
                        label={t("trackingSync.ssid")}
                        testID="sync-ssid-input"
                        mono
                        value={ssidTyped}
                        onChangeText={(text) => save({ syncSsid: text }, onDebouncedSave)}
                        placeholder={t("trackingSync.ssid.placeholder")}
                        autoCapitalize="none"
                        autoCorrect={false}
                        error={ssidTyped.trim() === "" ? t("trackingSync.ssid.empty") : undefined}
                      />
                      {offerCurrentSsid && (
                        <Button
                          variant="secondary"
                          title={t("trackingSync.ssid.use", { ssid: currentSsid })}
                          testID="sync-ssid-use"
                          onPress={() => save({ syncSsid: currentSsid })}
                        />
                      )}
                    </View>
                  )}
                </React.Fragment>
              ))}
            </View>
          </Card>
        </>
      )}

      <SectionTitle style={styles.groupTop}>{t("trackingSync.accuracy.title")}</SectionTitle>
      <Card rows>
        <View accessibilityRole="radiogroup" accessibilityLabel={t("trackingSync.accuracy.title")} style={styles.group}>
          {ACCURACY_MODE_OPTIONS.map(({ value, labelKey, subKey }) => (
            <RadioRow
              key={value}
              testID={`accuracy-mode-${value}`}
              label={t(labelKey)}
              sub={t(subKey)}
              selected={settings.accuracyMode === value}
              onPress={() => save({ accuracyMode: value })}
            />
          ))}
        </View>
        <FieldMessage style={styles.hintTail}>{t("trackingSync.accuracy.hint")}</FieldMessage>
      </Card>

      <SectionTitle style={styles.groupTop}>{t("trackingSync.section.accuracy")}</SectionTitle>
      <Card rows>
        {activeProfile && activeProfile.accuracyThreshold !== null && (
          <ProfileOverride
            name={activeProfile.name}
            clause={t("trackingSync.filter.clause", {
              threshold: `${metersToInput(activeProfile.accuracyThreshold)} ${unit}`
            })}
            testID="profile-override-accuracy"
          />
        )}
        <SettingRow label={t("trackingSync.filter")} hint={filterHint}>
          <Toggle
            accessibilityLabel={t("trackingSync.filter")}
            value={settings.filterInaccurateLocations}
            onValueChange={(value) => save({ filterInaccurateLocations: value })}
          />
        </SettingRow>

        {settings.filterInaccurateLocations && (
          <View style={styles.filterField}>
            <NumericInput
              label={t("trackingSync.threshold")}
              placeholder="50"
              hint={t("trackingSync.threshold.hint", { unit })}
              {...numericProps("accuracyThreshold")}
            />
          </View>
        )}
      </Card>
    </View>
  )
}

const styles = StyleSheet.create({
  intro: {
    fontSize: fontSizes.body,
    ...fonts.regular,
    lineHeight: lineHeights.body,
    marginBottom: space.lg
  },
  group: {
    marginTop: -space.sm
  },
  groupTop: {
    marginTop: space.xl
  },
  // The row above already pays space.lg below it; the field's own bottom margin is the card's tail.
  reveal: {
    paddingLeft: size.iconColumn,
    marginTop: -space.xs
  },
  revealTail: {
    paddingBottom: space.lg
  },
  // Button bakes marginVertical space.sm, which completes the 16 to the next row.
  revealButtonTail: {
    paddingBottom: space.sm
  },
  // A rows Card strips its own vertical padding, so the trailing hint has to carry the card's inset.
  hintTail: {
    marginBottom: space.lg
  },
  batch: {
    paddingTop: space.lg
  },
  filterField: {
    marginTop: -space.xs
  }
})
