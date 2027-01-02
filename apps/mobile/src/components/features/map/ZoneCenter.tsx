/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { StyleSheet, View, type NativeSyntheticEvent } from "react-native"
import { Marker, type MarkerEvent } from "@maplibre/maplibre-react-native"
import { Plus } from "lucide-react-native"
import { size } from "../../../constants"
import type { ThemeColors } from "../../../types/global"

interface Props {
  latitude: number
  longitude: number
  colors: ThemeColors
  /** A tap on a marker never reaches the map. */
  onPress: (event: NativeSyntheticEvent<MarkerEvent>) => void
}

/** A cross at the center of the geofence being edited. */
export function ZoneCenter({ latitude, longitude, colors, onPress }: Props) {
  return (
    <Marker id="zone-center" lngLat={[longitude, latitude]} anchor="center" onPress={onPress}>
      <View style={styles.cross}>
        <Plus size={size.icon.md} color={colors.card} strokeWidth={6} />
        <View style={StyleSheet.absoluteFill}>
          <Plus size={size.icon.md} color={colors.text} strokeWidth={2} />
        </View>
      </View>
    </Marker>
  )
}

const styles = StyleSheet.create({
  cross: {
    width: size.icon.md,
    height: size.icon.md
  }
})
