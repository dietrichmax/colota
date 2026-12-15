/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native"
import { radius } from "@colota/shared"
import { useTheme } from "../../../hooks/useTheme"
import { fontSizes, fonts } from "../../../styles/typography"
import { size, STATE_LAYER_ALPHA } from "../../../constants"
import { rowStyles } from "./timelineRowStyles"
import { formatDuration, formatTime } from "../../../utils/geo"
import { stayLabel, stayTitle, type Stay } from "../../../utils/timeline"
import { useTranslation } from "../../../i18n/useTranslation"

/** The ring a stay's place number sits in, the mark the map draws the stay with; quieter inside a chip. */
export function StayRing({ number, chip = false }: { number: number; chip?: boolean }) {
  const { colors } = useTheme()
  const { fontScale } = useWindowDimensions()
  const diameter = Math.round(size.icon.md * Math.max(fontScale, 1))
  return (
    <View
      style={[
        styles.ring,
        chip && styles.chipRing,
        {
          width: diameter,
          height: diameter,
          borderColor: chip ? colors.textSecondary : colors.primary,
          backgroundColor: colors.card
        }
      ]}
    >
      <Text style={[styles.number, chip && fonts.semiBold, { color: colors.text }]}>{number}</Text>
    </View>
  )
}

type StayRowProps = {
  stay: Stay
  disabled: boolean
  onPress: () => void
  testID?: string
}

export function StayRow({ stay, disabled, onPress, testID }: StayRowProps) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const title = stayTitle(stay)
  const start = formatTime(stay.from.timestamp ?? 0)
  const end = formatTime(stay.to.timestamp ?? 0)
  const length = (stay.to.timestamp ?? 0) - (stay.from.timestamp ?? 0)

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={stayLabel(stay)}
      accessibilityHint={t("history.stay.hint")}
      accessibilityState={{ disabled }}
      disabled={disabled}
      android_ripple={{ color: colors.text + STATE_LAYER_ALPHA }}
      onPress={onPress}
      style={rowStyles.row}
    >
      <View style={rowStyles.glyph}>
        <StayRing number={stay.number} />
      </View>
      <View style={rowStyles.column}>
        <View style={rowStyles.titleRow}>
          <Text style={[rowStyles.title, { color: colors.text }]}>{title}</Text>
          <Text style={[rowStyles.time, { color: colors.textSecondary }]}>
            {start} - {end}
          </Text>
        </View>
        <Text style={[rowStyles.detail, { color: colors.textSecondary }]}>{formatDuration(length)}</Text>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  ring: {
    borderRadius: radius.pill,
    borderWidth: 3,
    alignItems: "center",
    justifyContent: "center"
  },
  chipRing: {
    borderWidth: 2
  },
  number: {
    fontSize: fontSizes.micro,
    ...fonts.bold
  }
})
