/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useState, useEffect, useCallback, useLayoutEffect, useRef, useMemo } from "react"
import { View, StyleSheet, ScrollView, DeviceEventEmitter } from "react-native"
import { usePreventRemove } from "@react-navigation/native"
import { useTheme } from "../hooks/useTheme"
import { useOtherGeofences } from "../hooks/useOtherGeofences"
import NativeLocationService from "../services/NativeLocationService"
import { showAlert, showConfirm } from "../services/modalService"
import {
  Button,
  Card,
  Container,
  Divider,
  FieldMessage,
  HeaderAction,
  ListItem,
  SettingRow,
  Toggle,
  TextField
} from "../components"
import { GpsWhilePausedSheet } from "../components/features/geofences/GpsWhilePausedSheet"
import { StepperField } from "../components/features/geofences/StepperField"
import { MapActionButton, mapActionStyles } from "../components/features/map/MapActionButton"
import { PlaceCircleMap } from "../components/features/places/PlaceCircleMap"
import { Check, Trash2 } from "lucide-react-native"
import { logger } from "../utils/logger"
import { formatShortDistance, inputToMeters, metersToInput, newZoneRadius, shortDistanceUnit } from "../utils/geo"
import { gpsText } from "../utils/geofenceRow"
import { MINUTE_STEPS, RADIUS_STEPS } from "../utils/zoneSteps"
import { parsePositiveInt, isPositiveInt } from "../utils/settingsValidation"
import type { RootScreenProps } from "../types/navigation"
import { space } from "../constants"
import { useTranslation } from "../i18n/useTranslation"
import { t as translate } from "../i18n/t"

/** Leaving a larger zone saves no point at its center (`FixRecorder.MAX_CENTRE_RADIUS`). */
const MAX_CENTRE_RADIUS = 1000

declare function requestIdleCallback(callback: () => void): number
declare function cancelIdleCallback(handle: number): void

export function GeofenceEditorScreen({ navigation, route }: RootScreenProps<"Geofence Editor">) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const geofenceId = route?.params?.geofenceId as number | undefined
  const isEditing = !!geofenceId
  const others = useOtherGeofences(geofenceId)

  const [name, setName] = useState("")
  const initialRadius = newZoneRadius()
  const [radiusStr, setRadiusStr] = useState(String(metersToInput(initialRadius)))
  const [radius, setRadius] = useState<number>(initialRadius)
  const [pauseTracking, setPauseTracking] = useState(true)
  const [pauseOnWifi, setPauseOnWifi] = useState(false)
  const [pauseOnMotionless, setPauseOnMotionless] = useState(false)
  const [motionlessTimeoutStr, setMotionlessTimeoutStr] = useState("1")
  const [heartbeatEnabled, setHeartbeatEnabled] = useState(false)
  const [heartbeatIntervalStr, setHeartbeatIntervalStr] = useState("15")
  const [gpsOpen, setGpsOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const placedOnEntry = useRef(route?.params?.lat != null)
  const [coord, setCoord] = useState<{ lat: number; lon: number } | null>(
    route?.params?.lat != null && route?.params?.lon != null ? { lat: route.params.lat, lon: route.params.lon } : null
  )

  const savedState = useRef({
    name: "",
    radius: initialRadius,
    pauseTracking: true,
    pauseOnWifi: false,
    pauseOnMotionless: false,
    motionlessTimeoutStr: "1",
    heartbeatEnabled: false,
    heartbeatIntervalStr: "15",
    coord: null as { lat: number; lon: number } | null
  })

  const hasChanges = useMemo(() => {
    const s = savedState.current
    return (
      name !== s.name ||
      coord?.lat !== s.coord?.lat ||
      coord?.lon !== s.coord?.lon ||
      radius !== s.radius ||
      pauseTracking !== s.pauseTracking ||
      pauseOnWifi !== s.pauseOnWifi ||
      pauseOnMotionless !== s.pauseOnMotionless ||
      parsePositiveInt(motionlessTimeoutStr, 10) !== parsePositiveInt(s.motionlessTimeoutStr, 10) ||
      heartbeatEnabled !== s.heartbeatEnabled ||
      parsePositiveInt(heartbeatIntervalStr, 15) !== parsePositiveInt(s.heartbeatIntervalStr, 15)
    )
  }, [
    name,
    coord,
    radius,
    pauseTracking,
    pauseOnWifi,
    pauseOnMotionless,
    motionlessTimeoutStr,
    heartbeatEnabled,
    heartbeatIntervalStr
  ])

  const leaving = useRef(false)
  const asking = useRef(false)
  const leave = useCallback(() => {
    leaving.current = true
    navigation.goBack()
  }, [navigation])
  usePreventRemove(!isEditing || hasChanges, async ({ data }) => {
    if (!leaving.current) {
      // A second answer, or one given after a save has left, would also close the list below.
      if (saving || asking.current) return
      asking.current = true
      const discard = await showConfirm({
        title: t("geofenceEditor.discard.title"),
        message: t("geofenceEditor.discard.message"),
        confirmText: t("common.discard"),
        cancelText: t("geofenceEditor.discard.keep"),
        destructive: true
      })
      asking.current = false
      if (!discard) return
    }
    navigation.dispatch(data.action)
  })

  useEffect(() => {
    if (!geofenceId) return

    let cancelled = false

    const handle = requestIdleCallback(() => {
      NativeLocationService.getGeofences()
        .then((geofences) => {
          if (cancelled) return
          const existing = geofences.find((g) => g.id === geofenceId)
          if (existing) {
            setName(existing.name)
            setRadiusStr(String(metersToInput(existing.radius)))
            setRadius(existing.radius)
            // A coordinate carried in is newer than the stored one, so the load must not undo it.
            if (!placedOnEntry.current) setCoord({ lat: existing.lat, lon: existing.lon })
            setPauseTracking(existing.pauseTracking)
            setPauseOnWifi(existing.pauseOnWifi)
            setPauseOnMotionless(existing.pauseOnMotionless)
            setMotionlessTimeoutStr(String(existing.motionlessTimeoutMinutes))
            setHeartbeatEnabled(existing.heartbeatEnabled ?? false)
            setHeartbeatIntervalStr(String(existing.heartbeatIntervalMinutes ?? 15))
            savedState.current = {
              name: existing.name,
              radius: existing.radius,
              pauseTracking: existing.pauseTracking,
              pauseOnWifi: existing.pauseOnWifi,
              pauseOnMotionless: existing.pauseOnMotionless,
              motionlessTimeoutStr: String(existing.motionlessTimeoutMinutes),
              heartbeatEnabled: existing.heartbeatEnabled ?? false,
              heartbeatIntervalStr: String(existing.heartbeatIntervalMinutes ?? 15),
              coord: { lat: existing.lat, lon: existing.lon }
            }
          }
        })
        .catch((err) => {
          if (cancelled) return
          logger.error("[GeofenceEditor] Failed to load geofence:", err)
          // The non-hook t, so a language change never re-runs the load over unsaved edits.
          showAlert(translate("common.error"), translate("geofenceEditor.loadFailed"), "error")
          leave()
        })
    })

    return () => {
      cancelled = true
      cancelIdleCallback(handle)
    }
  }, [geofenceId, leave])

  useEffect(() => {
    const { lat, lon } = route?.params ?? {}
    if (lat != null && lon != null) setCoord({ lat, lon })
  }, [route?.params])

  const handleRadiusChange = useCallback((val: string) => {
    setRadiusStr(val)
    const num = Number(val)
    if (!isNaN(num) && num > 0) setRadius(inputToMeters(num))
  }, [])

  const handleSave = useCallback(async () => {
    const trimmedName = name.trim()
    if (!trimmedName) {
      showAlert(t("geofenceEditor.missingName.title"), t("geofenceEditor.missingName.message"), "warning")
      return
    }
    if (!(Number(radiusStr) > 0)) {
      showAlert(t("geofenceEditor.invalidRadius.title"), t("geofenceEditor.invalidRadius.message"), "warning")
      return
    }
    const effectiveHeartbeat = parsePositiveInt(heartbeatIntervalStr, Number(savedState.current.heartbeatIntervalStr))
    const effectiveTimeout = parsePositiveInt(motionlessTimeoutStr, Number(savedState.current.motionlessTimeoutStr))

    setSaving(true)
    try {
      if (!isEditing || trimmedName !== savedState.current.name) {
        const geofences = await NativeLocationService.getGeofences()
        if (geofences.some((g) => g.id !== geofenceId && g.name === trimmedName)) {
          showAlert(
            t("geofenceEditor.duplicateName.title"),
            t("geofenceEditor.duplicateName.message", { name: trimmedName }),
            "warning"
          )
          return
        }
      }
      if (isEditing && geofenceId) {
        await NativeLocationService.updateGeofence({
          id: geofenceId,
          name: trimmedName,
          lat: coord?.lat,
          lon: coord?.lon,
          radius,
          pauseTracking,
          pauseOnWifi,
          pauseOnMotionless,
          motionlessTimeoutMinutes: effectiveTimeout,
          heartbeatEnabled,
          heartbeatIntervalMinutes: effectiveHeartbeat
        })
      } else {
        if (!coord) return
        await NativeLocationService.createGeofence({
          name: trimmedName,
          lat: coord.lat,
          lon: coord.lon,
          radius,
          enabled: true,
          pauseTracking,
          pauseOnWifi,
          pauseOnMotionless,
          motionlessTimeoutMinutes: effectiveTimeout,
          heartbeatEnabled,
          heartbeatIntervalMinutes: effectiveHeartbeat
        })
      }
      DeviceEventEmitter.emit("geofenceUpdated")
      leave()
    } catch (err) {
      logger.error("[GeofenceEditor] Save failed:", err)
      showAlert(t("common.error"), t("geofenceEditor.saveFailed"), "error")
    } finally {
      setSaving(false)
    }
  }, [
    name,
    coord,
    radius,
    radiusStr,
    pauseTracking,
    pauseOnWifi,
    pauseOnMotionless,
    motionlessTimeoutStr,
    heartbeatEnabled,
    heartbeatIntervalStr,
    isEditing,
    geofenceId,
    leave,
    t
  ])

  const handleDelete = useCallback(async () => {
    if (!geofenceId) return
    const confirmed = await showConfirm({
      title: t("geofenceEditor.delete.title"),
      message: t("geofenceEditor.delete.message", { name }),
      confirmText: t("common.delete"),
      destructive: true
    })
    if (!confirmed) return
    try {
      await NativeLocationService.deleteGeofence(geofenceId)
      DeviceEventEmitter.emit("geofenceUpdated")
      leave()
    } catch (err) {
      logger.error("[GeofenceEditor] Delete failed:", err)
      showAlert(t("common.error"), t("geofenceEditor.deleteFailed"), "error")
    }
  }, [geofenceId, name, leave, t])

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: isEditing
        ? () => (
            <HeaderAction
              icon={Trash2}
              label={t("geofenceEditor.delete.title")}
              color={colors.error}
              onPress={handleDelete}
              testID="delete-geofence-btn"
            />
          )
        : undefined
    })
  }, [navigation, isEditing, handleDelete, colors.error, t])

  const mapName = name.trim() || t("geofenceEditor.newZone")
  const changeLocation = useCallback(() => {
    navigation.navigate("Place Zone", { geofenceId, name: mapName, radius, lat: coord?.lat, lon: coord?.lon })
  }, [navigation, geofenceId, mapName, radius, coord])

  const closeGps = useCallback(() => {
    setGpsOpen(false)
    // Save can't show an error that is inside the closed sheet.
    setMotionlessTimeoutStr((typed) => (isPositiveInt(typed) ? typed : savedState.current.motionlessTimeoutStr))
  }, [])

  const pauseHint = !pauseTracking
    ? "geofenceEditor.pause.hintOff"
    : radius > MAX_CENTRE_RADIUS
      ? "geofenceEditor.pause.hintLarge"
      : "geofenceEditor.pause.hint"

  return (
    <Container>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={styles.map}>
          {coord && (
            <PlaceCircleMap
              latitude={coord.lat}
              longitude={coord.lon}
              radius={radius}
              name={mapName}
              others={others}
              onPress={changeLocation}
              accessibilityLabel={t("geofenceEditor.map", { radius: formatShortDistance(radius) })}
              style={styles.fullWidth}
            />
          )}
          <MapActionButton
            label={t("geofenceEditor.changeLocation")}
            accessibilityRole="button"
            onPress={changeLocation}
            style={mapActionStyles.left}
            testID="change-location-btn"
          />
        </View>

        <View style={styles.content}>
          <Card rows>
            <SettingRow label={t("geofenceEditor.name")}>
              <TextField
                testID="geofence-name-input"
                accessibilityLabel={t("geofenceEditor.name")}
                style={styles.nameInput}
                value={name}
                onChangeText={setName}
                placeholder={t("geofenceEditor.name.placeholder")}
              />
            </SettingRow>
            <StepperField
              label={t("geofenceEditor.radius")}
              value={radiusStr}
              onChange={handleRadiusChange}
              unit={shortDistanceUnit()}
              steps={RADIUS_STEPS}
              keyboardType="numeric"
              placeholder={String(metersToInput(initialRadius))}
              testID="geofence-radius-input"
            />
          </Card>

          <Card rows>
            <SettingRow label={t("geofenceEditor.pause")} hint={t(pauseHint)}>
              <Toggle
                accessibilityLabel={t("geofenceEditor.pause")}
                testID="pause-tracking-toggle"
                value={pauseTracking}
                onValueChange={setPauseTracking}
              />
            </SettingRow>
            {pauseTracking && (
              <>
                <Divider tight />
                <ListItem
                  label={t("geofenceEditor.gps")}
                  sub={gpsText({ pauseOnWifi, pauseOnMotionless })}
                  subLines={2}
                  onPress={() => setGpsOpen(true)}
                  testID="gps-while-paused-row"
                />
                <Divider tight />
                <SettingRow label={t("geofenceEditor.heartbeat")} hint={t("geofenceEditor.heartbeat.hint")}>
                  <Toggle
                    accessibilityLabel={t("geofenceEditor.heartbeat")}
                    testID="heartbeat-toggle"
                    value={heartbeatEnabled}
                    onValueChange={setHeartbeatEnabled}
                  />
                </SettingRow>
                {heartbeatEnabled && (
                  <>
                    <StepperField
                      label={t("geofenceEditor.heartbeatInterval")}
                      value={heartbeatIntervalStr}
                      onChange={setHeartbeatIntervalStr}
                      unit={t("unit.min")}
                      steps={MINUTE_STEPS}
                      keyboardType="number-pad"
                      placeholder="15"
                      testID="heartbeat-interval-input"
                    />
                    {!isPositiveInt(heartbeatIntervalStr) && (
                      <FieldMessage variant="error" style={styles.intervalError}>
                        {t("geofenceEditor.atLeastMinute")}
                      </FieldMessage>
                    )}
                  </>
                )}
              </>
            )}
          </Card>
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <Button
          title={t("geofenceEditor.save")}
          loading={saving}
          onPress={handleSave}
          disabled={
            saving ||
            (isEditing && !hasChanges) ||
            (pauseTracking && heartbeatEnabled && !isPositiveInt(heartbeatIntervalStr))
          }
          icon={Check}
        />
      </View>

      <GpsWhilePausedSheet
        visible={gpsOpen}
        onClose={closeGps}
        onWifi={pauseOnWifi}
        onWifiChange={setPauseOnWifi}
        onMotionless={pauseOnMotionless}
        onMotionlessChange={setPauseOnMotionless}
        timeout={motionlessTimeoutStr}
        onTimeoutChange={setMotionlessTimeoutStr}
      />
    </Container>
  )
}

const styles = StyleSheet.create({
  map: { height: 240 },
  fullWidth: { height: "100%", borderRadius: 0 },
  content: { padding: space.lg, gap: space.lg },
  nameInput: { flex: 1 },
  intervalError: { marginBottom: space.lg },
  footer: { paddingHorizontal: space.lg, paddingVertical: space.sm }
})
