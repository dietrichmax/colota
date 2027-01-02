/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { ActivityIndicator, StyleSheet, View } from "react-native"
import { useTheme } from "../../hooks/useTheme"
import { Container } from "./Container"

export function ScreenLoading() {
  const { colors } = useTheme()
  return (
    <Container>
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    </Container>
  )
}

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: "center", justifyContent: "center" }
})
