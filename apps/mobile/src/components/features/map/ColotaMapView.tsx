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
import { useIsFocused } from "@react-navigation/native"
import { useTheme } from "../../../hooks/useTheme"
import { useTimeout } from "../../../hooks/useTimeout"
import {
  DEFAULT_MAP_ZOOM,
  MAP_ANIMATION_DURATION_MS,
  MAP_SETTLE_MS,
  MAP_STYLE_URL_DARK,
  MAP_STYLE_URL_LIGHT,
  MAX_MAP_ZOOM,
  size,
  space
} from "../../../constants"
import NativeLocationService from "../../../services/NativeLocationService"
import { CompassNeedle } from "./CompassNeedle"
import { MapActionButton, mapActionStyles } from "./MapActionButton"
import { MapAttribution } from "./MapAttribution"
import { logger } from "../../../utils/logger"
import { t } from "../../../i18n/t"
import { useTranslation } from "../../../i18n/useTranslation"

/** Degrees the map may be off north or tilted before the compass shows. */
const COMPASS_MIN_DEGREES = 3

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
  /** The compass starts turning the camera, for MAP_ANIMATION_DURATION_MS. */
  onCompassPress?: () => void
  onRegionDidChange?: (payload: RegionChangePayload) => void
  onMapReady?: () => void
  /** Once the map has settled after drawing, so a caller can read which symbols it placed. */
  onIdle?: () => void
  cameraPadding?: ViewPadding
  controlsBottom?: number
  controlsEnd?: number
  /** Keeps north up and the map flat, so it needs no compass. */
  northUp?: boolean
  style?: StyleProp<ViewStyle>
  children?: React.ReactNode
}

export const ColotaMapView = forwardRef<ColotaMapRef, Props>(function ColotaMapViewInner(
  {
    initialCenter,
    initialZoom = DEFAULT_MAP_ZOOM,
    onPress,
    onCompassPress,
    onRegionDidChange,
    onMapReady,
    onIdle,
    cameraPadding,
    controlsBottom,
    controlsEnd,
    northUp,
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
  const [pitch, setPitch] = useState(0)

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
      const { bearing, pitch: tilt, userInteraction, bounds } = event.nativeEvent
      setHeading(bearing ?? 0)
      setPitch(tilt ?? 0)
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
    onCompassPress?.()
    if (cameraRef.current) {
      cameraRef.current.setStop({
        bearing: 0,
        pitch: 0,
        duration: MAP_ANIMATION_DURATION_MS,
        easing: "ease"
      })
    }
  }, [onCompassPress])

  const handlePress = useCallback(
    (event: NativeSyntheticEvent<{ lngLat: [number, number] }>) => {
      if (onPress) {
        const [lon, lat] = event.nativeEvent.lngLat
        onPress({ latitude: lat, longitude: lon })
      }
    },
    [onPress]
  )

  // Android reports a bearing from 0 to 360.
  const offNorth = Math.min(heading, 360 - heading)
  const showCompass = offNorth > COMPASS_MIN_DEGREES || pitch > COMPASS_MIN_DEGREES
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
          touchRotate={!northUp}
          touchPitch={!northUp}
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
          <CompassNeedle heading={heading} pitch={pitch} color={colors.textLight} />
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
