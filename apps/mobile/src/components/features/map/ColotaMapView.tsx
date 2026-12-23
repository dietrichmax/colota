/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useRef, useImperativeHandle, forwardRef, useState, useEffect, useCallback } from "react"
import { StyleProp, ViewStyle, View, StyleSheet } from "react-native"
import { Map, Camera } from "@maplibre/maplibre-react-native"
import type {
  MapRef,
  CameraRef,
  ViewStateChangeEvent,
  LngLatBounds,
  ViewPadding
} from "@maplibre/maplibre-react-native"
import type { NativeSyntheticEvent } from "react-native"
import { Compass } from "lucide-react-native"
import { useIsFocused } from "@react-navigation/native"
import { useTheme } from "../../../hooks/useTheme"
import { useTimeout } from "../../../hooks/useTimeout"
import {
  DEFAULT_MAP_ZOOM,
  MAP_SETTLE_MS,
  MAP_STYLE_URL_DARK,
  MAP_STYLE_URL_LIGHT,
  MAX_MAP_ZOOM,
  size,
  space
} from "../../../constants"
import NativeLocationService from "../../../services/NativeLocationService"
import { MapActionButton, mapActionStyles } from "./MapActionButton"
import { MapAttribution } from "./MapAttribution"
import { logger } from "../../../utils/logger"
import { t } from "../../../i18n/t"
import { useTranslation } from "../../../i18n/useTranslation"

export interface ColotaMapRef {
  camera: CameraRef | null
  mapView: MapRef | null
}

export interface RegionChangePayload {
  heading: number
  isUserInteraction: boolean
  bounds: LngLatBounds
}

interface Props {
  initialCenter: [number, number] // [lon, lat]
  initialZoom?: number
  onPress?: (coords: { latitude: number; longitude: number }) => void
  onRegionDidChange?: (payload: RegionChangePayload) => void
  onMapReady?: () => void
  /** Once the map has settled after drawing, so a caller can read which symbols it placed. */
  onIdle?: () => void
  cameraPadding?: ViewPadding
  controlsBottom?: number
  controlsEnd?: number
  style?: StyleProp<ViewStyle>
  children?: React.ReactNode
}

export const ColotaMapView = forwardRef<ColotaMapRef, Props>(function ColotaMapViewInner(
  {
    initialCenter,
    initialZoom = DEFAULT_MAP_ZOOM,
    onPress,
    onRegionDidChange,
    onMapReady,
    onIdle,
    cameraPadding,
    controlsBottom,
    controlsEnd,
    style,
    children
  },
  ref
) {
  const cameraRef = useRef<CameraRef>(null)
  const mapViewRef = useRef<MapRef>(null)
  const { colors, mode } = useTheme()
  useTranslation()
  const isDark = mode === "dark"

  // Null until the setting is read: a default here would ask the default server on a phone set to its own.
  const [mapStyles, setMapStyles] = useState<{ light: string; dark: string } | null>(null)
  const [heading, setHeading] = useState(0)

  const isFocused = useIsFocused()

  useEffect(() => {
    if (!isFocused) return
    Promise.all([
      NativeLocationService.getSetting("mapStyleUrlLight"),
      NativeLocationService.getSetting("mapStyleUrlDark")
    ])
      .then(([light, dark]) => setMapStyles({ light: light || MAP_STYLE_URL_LIGHT, dark: dark || MAP_STYLE_URL_DARK }))
      .catch(() => setMapStyles((styles) => styles ?? { light: MAP_STYLE_URL_LIGHT, dark: MAP_STYLE_URL_DARK }))
  }, [isFocused])

  useImperativeHandle(
    ref,
    () => ({
      get camera() {
        return cameraRef.current
      },
      get mapView() {
        return mapViewRef.current
      }
    }),
    []
  )

  const mapStyle = isDark ? mapStyles?.dark : mapStyles?.light

  const hasPadding = cameraPadding !== undefined
  const { top, right, bottom, left } = cameraPadding ?? {}
  useEffect(() => {
    if (!hasPadding) return
    cameraRef.current?.setStop({ padding: { top, right, bottom, left }, duration: 0 })
  }, [hasPadding, top, right, bottom, left])

  const handleRegionDidChange = useCallback(
    (event: NativeSyntheticEvent<ViewStateChangeEvent>) => {
      const { bearing, userInteraction, bounds } = event.nativeEvent
      setHeading(bearing ?? 0)
      if (onRegionDidChange) {
        onRegionDidChange({ heading: bearing ?? 0, isUserInteraction: userInteraction, bounds })
      }
    },
    [onRegionDidChange]
  )

  const settle = useTimeout()
  const handleFrameDrawn = useCallback(() => {
    if (onIdle) settle.set(onIdle, MAP_SETTLE_MS)
  }, [onIdle, settle])

  const handleCompassPress = useCallback(() => {
    if (cameraRef.current) {
      cameraRef.current.setStop({
        bearing: 0,
        duration: 300,
        easing: "ease"
      })
    }
  }, [])

  const handlePress = useCallback(
    (event: NativeSyntheticEvent<{ lngLat: [number, number] }>) => {
      if (onPress) {
        const [lon, lat] = event.nativeEvent.lngLat
        onPress({ latitude: lat, longitude: lon })
      }
    },
    [onPress]
  )

  const showCompass = Math.abs(heading) > 3
  const columnEnd = controlsEnd !== undefined && { right: controlsEnd }
  const attributionStyle = [
    mapActionStyles.right,
    controlsBottom !== undefined && { bottom: controlsBottom },
    columnEnd
  ]
  const compassStyle = [
    mapActionStyles.right,
    controlsBottom === undefined
      ? styles.compassPosition
      : { bottom: controlsBottom + 2 * (size.iconColumn + space.lg) },
    columnEnd
  ]

  return (
    <View style={[styles.container, style]}>
      {mapStyle && (
        <Map
          ref={mapViewRef}
          style={styles.map}
          mapStyle={mapStyle}
          androidView="texture"
          attribution={false}
          logo={false}
          compass={false}
          onDidFinishLoadingMap={onMapReady}
          onDidFailLoadingMap={() => logger.error("[ColotaMapView] Map style failed to load")}
          onPress={onPress ? handlePress : undefined}
          onRegionDidChange={handleRegionDidChange}
          onDidFinishRenderingFrameFully={handleFrameDrawn}
        >
          <Camera
            ref={cameraRef}
            maxZoom={MAX_MAP_ZOOM}
            initialViewState={{
              center: initialCenter,
              zoom: initialZoom,
              ...(cameraPadding && { padding: cameraPadding })
            }}
          />

          {children}
        </Map>
      )}

      {/* Custom compass button */}
      {showCompass && (
        <MapActionButton
          onPress={handleCompassPress}
          style={compassStyle}
          accessibilityRole="button"
          accessibilityLabel={t("map.north")}
        >
          <View style={{ transform: [{ rotate: `${-heading}deg` }] }}>
            <Compass size={size.icon.md} color={colors.textLight} />
          </View>
        </MapActionButton>
      )}

      {mapStyle && <MapAttribution styleUrl={mapStyle} style={attributionStyle} />}
    </View>
  )
})

const styles = StyleSheet.create({
  container: { flex: 1 },
  map: { flex: 1 },
  compassPosition: { bottom: space.xxl + 2 * (size.iconColumn + space.lg) }
})
