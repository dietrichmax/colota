/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { StyleSheet, Text, View } from "react-native"
import { useTheme } from "../../../hooks/useTheme"
import { fontSizes, fonts, type } from "../../../styles/typography"
import { space } from "../../../constants"

/** The server a pairing link names. Never cut to one line like a StateLine, because the host is what the owner trusts. */
export function ServerAddress({ host, address }: { host: string; address: string }) {
  const { colors } = useTheme()
  return (
    <View style={styles.address}>
      <Text style={[styles.host, { color: colors.text }]}>{host}</Text>
      <Text style={[type.mono, { color: colors.textSecondary }]}>{address}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  address: {
    gap: space.xxs
  },
  host: {
    fontSize: fontSizes.label,
    ...fonts.semiBold
  }
})
