/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { StyleSheet, View } from "react-native"
import { Check } from "lucide-react-native"
import { radius } from "@colota/shared"
import { useTheme } from "../../../hooks/useTheme"
import { size } from "../../../constants"
import { TimelineRow } from "./TimelineRow"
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
import { useTranslation } from "../../../i18n/useTranslation"

type TripRowProps = {
  trip: Trip
  selected: boolean
  selecting: boolean
  open: boolean
  onPress: () => void
  onLongPress: () => void
  onOpenDetail: () => void
}

/** The trip's colour as an 8 dp dot, the same mark the map draws the trip in. */
export function TripSwatch({ index }: { index: number }) {
  return <View style={[styles.swatch, { backgroundColor: getTripColor(index) }]} />
}

export function TripRow({ trip, selected, selecting, open, onPress, onLongPress, onOpenDetail }: TripRowProps) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const { index } = trip
  const duration = trip.endTime - trip.startTime
  const avgSpeed = duration > 0 ? trip.distance / duration : 0
  const start = formatTime(trip.startTime)
  const end = formatTime(trip.endTime)

  return (
    <TimelineRow
      glyph={selected ? <Check size={size.icon.md} color={colors.onPrimaryContainer} /> : <TripSwatch index={index} />}
      title={t("history.trip", { index })}
      time={`${start} - ${end}`}
      detail={[formatDistance(trip.distance), formatDuration(duration), avgSpeed > 0 ? formatSpeed(avgSpeed) : null]
        .filter(Boolean)
        .join(" · ")}
      open={open}
      selected={selected}
      action={open ? { label: t("screen.tripDetail"), onPress: onOpenDetail, testID: "trip-details" } : undefined}
      accessibilityLabel={t("trip.a11y", {
        index,
        start,
        end,
        distance: spokenDistance(trip.distance),
        duration: spokenDuration(duration)
      })}
      accessibilityHint={selecting || open ? undefined : t("trip.hint")}
      onPress={onPress}
      onLongPress={onLongPress}
      testID={`trip-row-${index}`}
    />
  )
}

const styles = StyleSheet.create({
  swatch: {
    width: 8,
    height: 8,
    borderRadius: radius.pill
  }
})
