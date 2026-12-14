/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { StyleSheet, Text } from "react-native"
import { useTheme } from "../../hooks/useTheme"
import { fontSizes, fonts, lineHeights } from "../../styles/typography"
import { space } from "../../constants"

/** The one line of explanation a step opens with, above its first section. */
export function Intro({ children }: { children: string }) {
  const { colors } = useTheme()
  return <Text style={[styles.intro, { color: colors.textSecondary }]}>{children}</Text>
}

const styles = StyleSheet.create({
  intro: {
    fontSize: fontSizes.body,
    ...fonts.regular,
    lineHeight: lineHeights.body,
    marginBottom: space.lg
  }
})
