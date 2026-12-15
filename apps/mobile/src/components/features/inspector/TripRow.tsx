/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { Pressable, StyleSheet, Text, View } from "react-native"
import { Check } from "lucide-react-native"
import { radius } from "@colota/shared"
import { useTheme } from "../../../hooks/useTheme"
import { size, STATE_LAYER_ALPHA } from "../../../constants"
import { rowStyles } from "./timelineRowStyles"
import {
  formatDistance,
  formatDuration,
  formatSpeed,
  formatTime,
  spokenDistance,
  spokenDuration
} from "../../../utils/geo"
import { getTripColor } from "../../../utils/trips"
import type { Trip } from "../../../types/global"
import { t } from "../../../i18n/t"
import { useTranslation } from "../../../i18n/useTranslation"

type TripRowProps = {
  trip: Trip
  index: number
  selected: boolean
  /** The trip the map is focused on: selected for a screen reader, drawn with its colour dot and no fill. */
  focused?: boolean
  selecting: boolean
  onPress: () => void
  onLongPress: () => void
  testID?: string
}

/** The trip's colour as an 8 dp dot, the same mark the map draws the trip in. */
export function TripSwatch({ index }: { index: number }) {
  return <View style={[styles.swatch, { backgroundColor: getTripColor(index) }]} />
}

export function TripRow({
  trip,
  index,
  selected,
  focused = false,
  selecting,
  onPress,
  onLongPress,
  testID
}: TripRowProps) {
  const { colors } = useTheme()
  useTranslation()
  const duration = trip.endTime - trip.startTime
  const avgSpeed = duration > 0 ? trip.distance / duration : 0
  const start = formatTime(trip.startTime)
  const end = formatTime(trip.endTime)
  const detail = [formatDistance(trip.distance), formatDuration(duration), avgSpeed > 0 ? formatSpeed(avgSpeed) : null]
    .filter(Boolean)
    .join(" · ")

  const content = selected ? colors.onPrimaryContainer : colors.text
  const subContent = selected ? colors.onPrimaryContainer : colors.textSecondary

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={t("trip.a11y", {
        index,
        start,
        end,
        distance: spokenDistance(trip.distance),
        duration: spokenDuration(duration)
      })}
      accessibilityHint={selecting ? undefined : t("trip.opensDetails")}
      accessibilityState={{ selected: selected || focused }}
      android_ripple={{ color: colors.text + STATE_LAYER_ALPHA }}
      onPress={onPress}
      onLongPress={onLongPress}
      style={[rowStyles.row, selected && { backgroundColor: colors.primaryContainer }]}
    >
      <View style={rowStyles.glyph}>
        {selected ? <Check size={size.icon.md} color={content} /> : <TripSwatch index={index} />}
      </View>
      <View style={rowStyles.column}>
        <View style={rowStyles.titleRow}>
          <Text style={[rowStyles.title, { color: content }]}>Trip {index}</Text>
          <Text style={[rowStyles.time, { color: subContent }]}>
            {start} - {end}
          </Text>
        </View>
        <Text style={[rowStyles.detail, { color: subContent }]}>{detail}</Text>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  swatch: {
    width: 8,
    height: 8,
    borderRadius: radius.pill
  }
})
