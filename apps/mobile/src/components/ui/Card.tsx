/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { View, StyleSheet, ViewStyle, StyleProp } from "react-native"
import { useTheme } from "../../hooks/useTheme"
import { space, elevation } from "../../constants"
import { radius } from "@colota/shared"

type CardProps = {
  children: React.ReactNode
  style?: StyleProp<ViewStyle>
  testID?: string
  danger?: boolean
  variant?: "default" | "elevated"
  /** A card that is nothing but rows: it gives up its vertical padding so the first and last
   *  row's state layer reaches its edge. The rows already carry the spacing. */
  rows?: boolean
}

export function Card({ children, style, danger = false, variant = "default", rows = false, testID }: CardProps) {
  const { colors } = useTheme()

  const getVariantStyles = (): ViewStyle => {
    if (danger) {
      return {
        backgroundColor: colors.error + "12",
        borderColor: colors.error,
        borderWidth: 2
      }
    }
    if (variant === "elevated") {
      return {
        backgroundColor: colors.surfaceRaised,
        borderColor: "transparent",
        borderWidth: 0,
        elevation: elevation.raised
      }
    }
    return { backgroundColor: colors.card }
  }

  return (
    <View style={[styles.card, rows && styles.rowsCard, getVariantStyles(), style]} testID={testID}>
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    padding: space.lg,
    borderRadius: radius.md,
    width: "100%",
    // A row inside the card ripples to its own bounds, so the card has to clip the corners.
    overflow: "hidden"
  },
  rowsCard: {
    paddingVertical: 0
  }
})
