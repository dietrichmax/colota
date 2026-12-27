/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useEffect, useMemo, useRef, useState } from "react"
import { StyleSheet, View } from "react-native"
import { radius as corner } from "@colota/shared"
import { useTheme } from "../../../hooks/useTheme"
import { DEFAULT_MAP_ZOOM, MAP_ANIMATION_DURATION_MS, space } from "../../../constants"
import { ColotaMapView, type ColotaMapRef } from "../map/ColotaMapView"
import { GeofenceLayers } from "../map/GeofenceLayers"
import { buildGeofencesGeoJSON, geofenceBounds } from "../map/mapUtils"

type Props = {
  latitude: number
  longitude: number
  /** Metres. */
  radius: number
  name: string
  accessibilityLabel: string
}

const FIT_PADDING = { top: space.xxl, bottom: space.xxl, left: space.xxl, right: space.xxl }

/** The place's circle with its name, drawn as a geofence is, fitted again whenever the radius changes. */
export function PlaceCircleMap({ latitude, longitude, radius, name, accessibilityLabel }: Props) {
  const { colors } = useTheme()
  const mapRef = useRef<ColotaMapRef>(null)
  const [ready, setReady] = useState(false)

  const layers = useMemo(
    () => buildGeofencesGeoJSON([{ name, lat: latitude, lon: longitude, radius }], colors, colors.primary),
    [latitude, longitude, radius, name, colors]
  )

  useEffect(() => {
    if (!ready) return
    mapRef.current?.camera?.fitBounds(geofenceBounds([{ lat: latitude, lon: longitude, radius }]), {
      padding: FIT_PADDING,
      duration: MAP_ANIMATION_DURATION_MS
    })
  }, [ready, latitude, longitude, radius])

  return (
    <View style={styles.frame} accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      <ColotaMapView
        ref={mapRef}
        initialCenter={[longitude, latitude]}
        initialZoom={DEFAULT_MAP_ZOOM}
        onMapReady={() => setReady(true)}
        northUp
      >
        <GeofenceLayers fills={layers.fills} labels={layers.labels} haloColor={colors.card} />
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
