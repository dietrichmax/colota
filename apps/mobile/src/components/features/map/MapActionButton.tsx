/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { elevation, HIT_SLOP_SM, size, space, STATE_LAYER_ALPHA } from "../../../constants"
import React from "react"
import { Pressable, StyleSheet, Text, View, ViewStyle, StyleProp, PressableProps } from "react-native"
import { useTheme } from "../../../hooks/useTheme"
import { fonts, fontSizes } from "../../../styles/typography"
import { radius } from "@colota/shared"

interface Props {
  onPress: () => void
  style?: StyleProp<ViewStyle>
  /** Words in place of a glyph. */
  label?: string
  children?: React.ReactNode
  accessibilityLabel?: string
  accessibilityRole?: PressableProps["accessibilityRole"]
  accessibilityState?: PressableProps["accessibilityState"]
  anchored?: boolean
  testID?: string
}

export function MapActionButton({
  onPress,
  style,
  label,
  children,
  accessibilityLabel,
  accessibilityRole,
  accessibilityState,
  anchored = true,
  testID
}: Props) {
  const { colors } = useTheme()

  return (
    // The wrapper paints, clips and carries the slop: a touch never extends past the parent's bounds.
    <View
      hitSlop={HIT_SLOP_SM}
      style={[
        styles.disc,
        anchored && styles.anchored,
        label !== undefined && [styles.wide, styles.limited],
        { backgroundColor: colors.surfaceRaised },
        style
      ]}
    >
      <Pressable
        android_ripple={{ color: colors.text + STATE_LAYER_ALPHA }}
        style={[styles.button, label !== undefined && [styles.wide, styles.labelled]]}
        onPress={onPress}
        hitSlop={HIT_SLOP_SM}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole={accessibilityRole}
        accessibilityState={accessibilityState}
        testID={testID}
      >
        {label !== undefined && (
          <Text numberOfLines={1} style={[styles.label, { color: colors.text }]}>
            {label}
          </Text>
        )}
        {children}
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  disc: {
    overflow: "hidden",
    width: size.iconColumn,
    height: size.iconColumn,
    borderRadius: radius.md,
    elevation: elevation.floating,
    zIndex: 10
  },
  button: {
    width: size.iconColumn,
    height: size.iconColumn,
    justifyContent: "center",
    alignItems: "center"
  },
  wide: { width: "auto" },
  /** Leaves the map credits free at large font sizes. */
  limited: { maxWidth: "75%" },
  labelled: { paddingHorizontal: space.lg },
  label: { fontSize: fontSizes.label, ...fonts.semiBold },
  anchored: { position: "absolute", bottom: space.xxl },
  right: { right: space.lg },
  left: { left: space.lg }
})

export { styles as mapActionStyles }
