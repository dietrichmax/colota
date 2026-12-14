/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { StyleSheet, Text } from "react-native"
import { useTheme } from "../../hooks/useTheme"
import { fontSizes, fonts, lineHeights } from "../../styles/typography"

/** A sentence inside a card; the card's content spaces it. */
export function Description({ children }: { children: string }) {
  const { colors } = useTheme()
  return <Text style={[styles.description, { color: colors.textSecondary }]}>{children}</Text>
}

const styles = StyleSheet.create({
  description: {
    fontSize: fontSizes.description,
    ...fonts.regular,
    lineHeight: lineHeights.description
  }
})
