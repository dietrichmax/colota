/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { View, Text, StyleSheet, type NativeSyntheticEvent } from "react-native"
import type { MarkerEvent } from "@maplibre/maplibre-react-native"
import { LocateFixed } from "lucide-react-native"
import { useTheme } from "../hooks/useTheme"
import { useTracking, useCoords } from "../contexts/TrackingProvider"
import NativeLocationService from "../services/NativeLocationService"
import { Button, Container } from "../components"
import { ColotaMapView, ColotaMapRef } from "../components/features/map/ColotaMapView"
import { GeofenceLayers } from "../components/features/map/GeofenceLayers"
import { UserLocationOverlay } from "../components/features/map/UserLocationOverlay"
import { ZoneCenter } from "../components/features/map/ZoneCenter"
import { MapActionButton, mapActionStyles } from "../components/features/map/MapActionButton"
import { buildGeofencesGeoJSON } from "../components/features/map/mapUtils"
import { fontSizes, fonts } from "../styles/typography"
import { DEFAULT_MAP_ZOOM, MAP_ANIMATION_DURATION_MS, WORLD_MAP_ZOOM, size, space } from "../constants"
import { useTranslation } from "../i18n/useTranslation"
import { formatShortDistance } from "../utils/geo"
import { logger } from "../utils/logger"
import { RootScreenProps } from "../types/navigation"
import type { Geofence, LocationCoords } from "../types/global"

const WORLD_CENTER: [number, number] = [0, 0]

export function PlaceZoneScreen({ navigation, route }: RootScreenProps<"Place Zone">) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const { tracking } = useTracking()
  const coords = useCoords()
  const mapRef = useRef<ColotaMapRef>(null)

  const { geofenceId, name, radius, lat, lon } = route.params
  const [picked, setPicked] = useState<{ lat: number; lon: number } | null>(
    lat != null && lon != null ? { lat, lon } : null
  )
  const [others, setOthers] = useState<Geofence[]>([])
  // `undefined` until the database has answered, so the map never opens on [0, 0] at street zoom and jumps.
  const [savedFix, setSavedFix] = useState<LocationCoords | null | undefined>(undefined)

  const liveFix = tracking && coords ? coords : null

  useEffect(() => {
    if (liveFix) {
      setSavedFix(liveFix)
      return
    }
    let active = true
    NativeLocationService.getMostRecentLocation()
      .then((latest) => {
        if (!active) return
        setSavedFix(latest ? { latitude: latest.latitude, longitude: latest.longitude, accuracy: 0 } : null)
      })
      .catch((err) => {
        logger.error("[PlaceZoneScreen] Failed to read the last known location:", err)
        if (active) setSavedFix(null)
      })
    return () => {
      active = false
    }
  }, [liveFix])

  useEffect(() => {
    let active = true
    NativeLocationService.getGeofences()
      .then((zones) => {
        if (active) setOthers(zones.filter((zone) => zone.id !== geofenceId))
      })
      .catch((err) => logger.error("[PlaceZoneScreen] Failed to load the other geofences:", err))
    return () => {
      active = false
    }
  }, [geofenceId])

  const position = liveFix ?? savedFix ?? null
  const hasZoneCoord = lat != null && lon != null
  const ready = hasZoneCoord || liveFix !== null || savedFix !== undefined

  const initialCenter = useMemo<[number, number] | undefined>(() => {
    if (lat != null && lon != null) return [lon, lat]
    if (position) return [position.longitude, position.latitude]
    return undefined
  }, [lat, lon, position])

  // The picked zone comes first, so its name stays when two names overlap.
  const zones = useMemo(
    () =>
      buildGeofencesGeoJSON(picked ? [{ name, lat: picked.lat, lon: picked.lon, radius }, ...others] : others, colors),
    [others, picked, name, radius, colors]
  )

  const handlePlaceAtFix = useCallback(() => {
    if (!position) return
    setPicked({ lat: position.latitude, lon: position.longitude })
    mapRef.current?.camera?.flyTo({
      center: [position.longitude, position.latitude],
      zoom: DEFAULT_MAP_ZOOM,
      duration: MAP_ANIMATION_DURATION_MS
    })
  }, [position])

  const handleMarkerPress = useCallback((event: NativeSyntheticEvent<MarkerEvent>) => {
    const [longitude, latitude] = event.nativeEvent.lngLat
    setPicked({ lat: latitude, lon: longitude })
  }, [])

  const handleConfirm = useCallback(() => {
    if (!picked) return
    navigation.popTo("Geofence Editor", { lat: picked.lat, lon: picked.lon }, { merge: true })
  }, [navigation, picked])

  return (
    <Container>
      <View style={styles.mapWrap}>
        {ready && (
          <ColotaMapView
            ref={mapRef}
            initialCenter={initialCenter ?? WORLD_CENTER}
            initialZoom={initialCenter ? DEFAULT_MAP_ZOOM : WORLD_MAP_ZOOM}
            onPress={(c) => setPicked({ lat: c.latitude, lon: c.longitude })}
            style={styles.map}
          >
            <GeofenceLayers fills={zones.fills} labels={zones.labels} haloColor={colors.background} />
            {position && (
              <UserLocationOverlay coords={position} isPaused={!liveFix} colors={colors} onPress={handleMarkerPress} />
            )}
            {picked && (
              <ZoneCenter latitude={picked.lat} longitude={picked.lon} colors={colors} onPress={handleMarkerPress} />
            )}
          </ColotaMapView>
        )}
        {position && (
          <MapActionButton
            style={[mapActionStyles.right, styles.locate]}
            accessibilityRole="button"
            accessibilityLabel={t(liveFix ? "placeZone.here" : "placeZone.hereLastKnown")}
            onPress={handlePlaceAtFix}
            testID="place-at-fix-btn"
          >
            <LocateFixed size={size.icon.md} color={colors.textLight} />
          </MapActionButton>
        )}
      </View>

      <View style={styles.footer}>
        <Text style={[styles.readout, { color: picked ? colors.text : colors.textSecondary }]}>
          {picked
            ? t("placeZone.readout", {
                coord: `${picked.lat.toFixed(5)}, ${picked.lon.toFixed(5)}`,
                radius: formatShortDistance(radius)
              })
            : t("placeZone.tap")}
        </Text>
        <Button title={t("placeZone.use")} onPress={handleConfirm} disabled={!picked} />
      </View>
    </Container>
  )
}

const styles = StyleSheet.create({
  mapWrap: { flex: 1 },
  map: { flex: 1 },
  locate: { bottom: space.xxl + size.iconColumn + space.lg },
  footer: { padding: space.lg, gap: space.sm },
  readout: { fontSize: fontSizes.description, ...fonts.regular }
})
