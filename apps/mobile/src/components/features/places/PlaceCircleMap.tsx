/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useEffect, useMemo, useRef, useState } from "react"
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native"
import { radius as corner } from "@colota/shared"
import { useTheme } from "../../../hooks/useTheme"
import { DEFAULT_MAP_ZOOM, MAP_ANIMATION_DURATION_MS, size, space } from "../../../constants"
import { ColotaMapView, type ColotaMapRef } from "../map/ColotaMapView"
import { GeofenceLayers } from "../map/GeofenceLayers"
import { ZoneCenter } from "../map/ZoneCenter"
import { buildGeofencesGeoJSON, geofenceBounds } from "../map/mapUtils"
import type { Geofence } from "../../../types/global"

type Props = {
  latitude: number
  longitude: number
  /** Metres. */
  radius: number
  name: string
  accessibilityLabel: string
  /** More geofences to draw. They don't change what the map fits. */
  others?: Geofence[]
  /** Called on a tap. With it the map stays still and marks the center. */
  onPress?: () => void
  style?: StyleProp<ViewStyle>
}

const NO_GEOFENCES: Geofence[] = []

const FIT_PADDING = { top: space.xxl, bottom: space.xxl, left: space.xxl, right: space.xxl }
/** Leaves room for the button over the lower edge. */
const BUTTON_PADDING = { ...FIT_PADDING, bottom: space.xxl + size.iconColumn + space.lg }

/** The circle of a place or a geofence with its name, fitted again whenever the radius changes. */
export function PlaceCircleMap({
  latitude,
  longitude,
  radius,
  name,
  accessibilityLabel,
  others = NO_GEOFENCES,
  onPress,
  style
}: Props) {
  const { colors } = useTheme()
  const mapRef = useRef<ColotaMapRef>(null)
  const [ready, setReady] = useState(false)
  const still = onPress !== undefined

  const layers = useMemo(
    () => buildGeofencesGeoJSON([{ name, lat: latitude, lon: longitude, radius }, ...others], colors),
    [latitude, longitude, radius, name, others, colors]
  )

  useEffect(() => {
    if (!ready) return
    mapRef.current?.camera?.fitBounds(geofenceBounds([{ lat: latitude, lon: longitude, radius }]), {
      padding: still ? BUTTON_PADDING : FIT_PADDING,
      duration: MAP_ANIMATION_DURATION_MS
    })
  }, [ready, latitude, longitude, radius, still])

  return (
    <View style={[styles.frame, style]} accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      <ColotaMapView
        ref={mapRef}
        initialCenter={[longitude, latitude]}
        initialZoom={DEFAULT_MAP_ZOOM}
        onMapReady={() => setReady(true)}
        northUp
        still={still}
        onPress={onPress}
      >
        <GeofenceLayers fills={layers.fills} labels={layers.labels} haloColor={colors.card} />
        {still && <ZoneCenter latitude={latitude} longitude={longitude} colors={colors} onPress={onPress} />}
      </ColotaMapView>
    </View>
  )
}

const styles = StyleSheet.create({
  frame: {
    height: 220,
    borderRadius: corner.sm,
    overflow: "hidden"
  }
})
