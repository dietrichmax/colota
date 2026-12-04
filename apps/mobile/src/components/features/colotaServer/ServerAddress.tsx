/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { StyleSheet, Text, View } from "react-native"
import { useTheme } from "../../../hooks/useTheme"
import { fontSizes, fonts, type } from "../../../styles/typography"
import { space } from "../../../constants"

export function ServerAddress({ label, host, address }: { label: string; host: string; address: string }) {
  const { colors } = useTheme()
  return (
    <View style={styles.address}>
      <Text style={[styles.body, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[type.title, { color: colors.text }]}>{host}</Text>
      <Text style={[type.mono, { color: colors.textSecondary }]}>{address}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  address: {
    paddingVertical: space.sm,
    gap: space.xxs
  },
  body: {
    fontSize: fontSizes.body,
    ...fonts.regular
  }
})
