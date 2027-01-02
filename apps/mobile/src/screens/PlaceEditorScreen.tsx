/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native"
import { Check, Trash2 } from "lucide-react-native"
import { DEFAULT_RADIUS, MAX_NAME, RADII, isName, withPlace, withoutPlace, type NamedPlace } from "@colota/shared"
import { Button, Card, ChipGroup, Container, TextField } from "../components"
import { PlaceCircleMap } from "../components/features/places/PlaceCircleMap"
import { useTheme } from "../hooks/useTheme"
import NativeLocationService from "../services/NativeLocationService"
import { showAlert, showConfirm } from "../services/modalService"
import { changePlaces, readPlaces, UnreadablePlaces } from "../utils/placeStore"
import { syncPlaces } from "../utils/placeSync"
import { metersToInput, shortDistanceUnit } from "../utils/geo"
import { logger } from "../utils/logger"
import { fontSizes, fonts, lineHeights } from "../styles/typography"
import { space } from "../constants"
import { useTranslation } from "../i18n/useTranslation"
import { t as translate } from "../i18n/t"
import type { RootScreenProps } from "../types/navigation"

const radiusLabel = (meters: number) => `${Math.round(metersToInput(meters))} ${shortDistanceUnit()}`

/**
 * Names the place a stay is at, or renames or deletes a named place. A rename keeps the place's centre; a new place
 * sits at the stay, or starts from the geofence the stay is in.
 */
export function PlaceEditorScreen({ navigation, route }: RootScreenProps<"Place Editor">) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const placeId = "placeId" in route.params ? route.params.placeId : null
  const start = "latitude" in route.params ? route.params : null
  // Undefined while a rename reads the place.
  const [place, setPlace] = useState<NamedPlace | null | undefined>(placeId ? undefined : null)
  const [name, setName] = useState(start?.name ?? "")
  const [radius, setRadius] = useState(start?.radius ?? DEFAULT_RADIUS)
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)

  useEffect(() => {
    if (!placeId) return
    let active = true
    readPlaces()
      .then((list) => {
        const found = list.places.find((candidate) => candidate.id === placeId)
        if (!found) throw new Error("The place is gone")
        if (!active) return
        setPlace(found)
        setName(found.name)
        setRadius(found.radius)
      })
      .catch((err) => {
        if (!active) return
        logger.error("[PlaceEditor] Failed to load the place:", err)
        // The non-hook t, so a language change never runs the load again over the typed name.
        showAlert(translate("common.error"), translate("placeEditor.loadFailed"), "error")
        navigation.goBack()
      })
    return () => {
      active = false
    }
  }, [placeId, navigation])

  useLayoutEffect(() => {
    if (place) navigation.setOptions({ headerTitle: place.name })
  }, [navigation, place])

  const center = place ?? start
  const trimmed = name.trim()
  const unchanged = place != null && trimmed === place.name && radius === place.radius
  const ownRadius = center?.radius
  const minRadius = start?.minRadius ?? 0
  const radii = (ownRadius && !RADII.includes(ownRadius) ? [...RADII, ownRadius].sort((a, b) => a - b) : RADII).filter(
    (value) => value >= minRadius
  )

  const run = useCallback(
    async (store: () => Promise<unknown>, failure: "placeEditor.saveFailed" | "placeEditor.deleteFailed") => {
      if (busy.current) return
      busy.current = true
      setSaving(true)
      try {
        await store()
        syncPlaces(true)
        navigation.goBack()
      } catch (err) {
        logger.error("[PlaceEditor] Failed to store the places:", err)
        showAlert(t("common.error"), t(err instanceof UnreadablePlaces ? "placeEditor.unreadable" : failure), "error")
      } finally {
        busy.current = false
        setSaving(false)
      }
    },
    [navigation, t]
  )

  const save = useCallback(() => {
    if (!center || !isName(trimmed)) return
    return run(async () => {
      const named: NamedPlace = {
        id: place?.id ?? (await NativeLocationService.newPlaceId()),
        name: trimmed,
        latitude: center.latitude,
        longitude: center.longitude,
        radius,
        added: place?.added ?? Math.floor(Date.now() / 1000)
      }
      await changePlaces((list) => withPlace(list, named))
    }, "placeEditor.saveFailed")
  }, [center, trimmed, place, radius, run])

  const remove = useCallback(async () => {
    if (!place) return
    const confirmed = await showConfirm({
      title: t("placeEditor.delete.title", { name: place.name }),
      message: t("placeEditor.delete.message"),
      confirmText: t("common.delete"),
      destructive: true
    })
    if (confirmed) await run(() => changePlaces((list) => withoutPlace(list, place.id)), "placeEditor.deleteFailed")
  }, [place, run, t])

  if (!center) {
    return (
      <Container>
        <View style={styles.loading}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      </Container>
    )
  }

  return (
    <Container>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={[styles.note, { color: colors.textSecondary }]}>{t("placeEditor.note")}</Text>
        <Card>
          <TextField
            label={t("placeEditor.name")}
            value={name}
            onChangeText={setName}
            maxLength={MAX_NAME}
            autoFocus={!placeId && !start?.name}
            testID="place-name-input"
          />
          <View style={styles.radius}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>{t("placeEditor.radius")}</Text>
            <ChipGroup
              options={radii.map((value) => ({
                value: String(value),
                label: radiusLabel(value),
                testID: `radius-${value}`
              }))}
              selected={String(radius)}
              onSelect={(value) => setRadius(Number(value))}
              accessibilityLabel={t("placeEditor.radius")}
            />
          </View>
        </Card>
        <Card>
          <PlaceCircleMap
            latitude={center.latitude}
            longitude={center.longitude}
            radius={radius}
            name={trimmed}
            accessibilityLabel={t("placeEditor.map", { radius: radiusLabel(radius) })}
          />
        </Card>
        <View>
          <Button
            title={t("common.save")}
            icon={Check}
            loading={saving}
            disabled={saving || !isName(trimmed) || unchanged}
            onPress={save}
            testID="place-save-btn"
          />
          {place && (
            <Button
              title={t("placeEditor.delete")}
              icon={Trash2}
              variant="danger"
              disabled={saving}
              onPress={remove}
              testID="place-delete-btn"
            />
          )}
        </View>
      </ScrollView>
    </Container>
  )
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center"
  },
  content: {
    padding: space.lg,
    paddingBottom: space.xxl,
    gap: space.lg
  },
  note: {
    fontSize: fontSizes.description,
    lineHeight: lineHeights.description,
    ...fonts.regular
  },
  radius: {
    marginTop: space.lg
  },
  fieldLabel: {
    fontSize: fontSizes.description,
    ...fonts.medium,
    marginBottom: space.sm
  }
})
