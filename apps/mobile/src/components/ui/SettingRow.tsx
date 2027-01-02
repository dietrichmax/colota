/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { View, Text, StyleSheet } from "react-native"
import { fontSizes, fonts, lineHeights } from "../../styles/typography"
import { useTheme } from "../../hooks/useTheme"
import { space, size } from "../../constants"

interface SettingRowProps {
  label: string
  hint?: string
  children: React.ReactNode
  disabled?: boolean
  /** Moves a wide control below the label when the two don't fit side by side. */
  wrap?: boolean
}

export function SettingRow({ label, hint, children, disabled = false, wrap = false }: SettingRowProps) {
  const { colors } = useTheme()
  return (
    <View style={[styles.settingRow, wrap && styles.wrap]}>
      <View style={[styles.settingContent, wrap ? styles.ownWidth : styles.fill]}>
        <Text style={[styles.settingLabel, { color: disabled ? colors.textDisabled : colors.text }]}>{label}</Text>
        {hint && (
          <Text style={[styles.settingHint, { color: disabled ? colors.textDisabled : colors.textSecondary }]}>
            {hint}
          </Text>
        )}
      </View>
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  settingRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    minHeight: size.row,
    paddingVertical: space.lg,
    // See ListItem: the inset is cancelled and reapplied so a press fills the card's width.
    marginHorizontal: -space.lg,
    paddingHorizontal: space.lg
  },
  settingContent: {
    marginEnd: space.lg
  },
  wrap: {
    flexWrap: "wrap",
    rowGap: space.sm
  },
  ownWidth: {
    flexGrow: 1
  },
  fill: {
    flex: 1
  },
  settingLabel: {
    fontSize: fontSizes.label,
    ...fonts.semiBold,
    marginBottom: space.xxs
  },
  settingHint: {
    fontSize: fontSizes.description,
    ...fonts.regular,
    lineHeight: lineHeights.description
  }
})
