/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { Pressable, StyleSheet, Text, View } from "react-native"
import { radius } from "@colota/shared"
import { useTheme } from "../../../hooks/useTheme"
import { fontSizes, fonts, lineHeights } from "../../../styles/typography"
import { HIT_SLOP_MD, size, space, STATE_LAYER_ALPHA } from "../../../constants"

type TimelineRowProps = {
  glyph: React.ReactNode
  title: string
  time: string
  detail: string
  /** Picked on the map: the row is filled and shows its button. */
  open: boolean
  /** Selected by long press. */
  selected?: boolean
  disabled?: boolean
  action?: { label: string; onPress: () => void; testID: string }
  /** Sits outside the row's own press area. */
  trailing?: React.ReactNode
  accessibilityLabel: string
  accessibilityHint?: string
  onPress: () => void
  onLongPress?: () => void
  testID?: string
}

export function TimelineRow({
  glyph,
  title,
  time,
  detail,
  open,
  selected = false,
  disabled = false,
  action,
  trailing,
  accessibilityLabel,
  accessibilityHint,
  onPress,
  onLongPress,
  testID
}: TimelineRowProps) {
  const { colors } = useTheme()
  const filled = open || selected
  const content = filled ? colors.onPrimaryContainer : colors.text
  const subContent = filled ? colors.onPrimaryContainer : colors.textSecondary
  const ripple = { color: colors.text + STATE_LAYER_ALPHA }

  return (
    <View style={[styles.box, open && styles.openBox, filled && { backgroundColor: colors.primaryContainer }]}>
      <View style={styles.line}>
        <Pressable
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          accessibilityHint={accessibilityHint}
          accessibilityState={{ selected, disabled, expanded: open }}
          disabled={disabled}
          android_ripple={ripple}
          onPress={onPress}
          onLongPress={onLongPress}
          style={[styles.row, open && styles.openRow]}
        >
          <View style={styles.glyph}>{glyph}</View>
          <View style={styles.column}>
            <View style={styles.titleRow}>
              <Text style={[styles.title, { color: content }]}>{title}</Text>
              <Text style={[styles.time, { color: content }]}>{time}</Text>
            </View>
            <Text style={[styles.detail, { color: subContent }]}>{detail}</Text>
          </View>
        </Pressable>
        {trailing}
      </View>
      {action && (
        <Pressable
          testID={action.testID}
          accessibilityRole="button"
          accessibilityLabel={action.label}
          android_ripple={ripple}
          hitSlop={HIT_SLOP_MD}
          onPress={action.onPress}
          style={[styles.actionChip, { backgroundColor: colors.card }]}
        >
          <Text style={[styles.actionLabel, { color: colors.text }]}>{action.label}</Text>
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  box: {
    marginHorizontal: -space.lg
  },
  // Narrower than the other rows. `openRow` has less padding to match, so the text still lines up.
  openBox: {
    marginHorizontal: -space.md,
    marginVertical: space.xs,
    borderRadius: radius.sm,
    overflow: "hidden"
  },
  line: {
    flexDirection: "row",
    alignItems: "center"
  },
  row: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.lg,
    minHeight: size.row,
    paddingVertical: space.md,
    paddingHorizontal: space.lg
  },
  openRow: {
    paddingHorizontal: space.md
  },
  glyph: {
    width: size.icon.md,
    alignItems: "center"
  },
  column: {
    flex: 1
  },
  titleRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-start",
    gap: space.sm
  },
  title: {
    flexGrow: 1,
    fontSize: fontSizes.label,
    ...fonts.semiBold
  },
  time: {
    fontSize: fontSizes.caption,
    lineHeight: lineHeights.caption,
    ...fonts.regular,
    fontVariant: ["tabular-nums"]
  },
  detail: {
    fontSize: fontSizes.description,
    lineHeight: lineHeights.description,
    ...fonts.regular,
    marginTop: space.xxs
  },
  actionChip: {
    alignSelf: "flex-start",
    justifyContent: "center",
    minHeight: size.chip,
    marginStart: space.md + size.icon.md + space.lg,
    marginEnd: space.md,
    marginBottom: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.sm,
    overflow: "hidden"
  },
  actionLabel: {
    fontSize: fontSizes.body,
    lineHeight: lineHeights.body,
    ...fonts.semiBold
  }
})
