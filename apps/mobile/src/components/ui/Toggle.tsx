/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { Pressable, StyleSheet, View } from "react-native"
import { radius } from "@colota/shared"
import { useTheme } from "../../hooks/useTheme"
import { size, STATE_LAYER_ALPHA } from "../../constants"

type ToggleProps = {
  value: boolean
  onValueChange: (value: boolean) => void
  /** In the row's own visible words, so Voice Access can resolve it. */
  accessibilityLabel: string
  disabled?: boolean
  testID?: string
}

export function Toggle({ value, onValueChange, accessibilityLabel, disabled = false, testID }: ToggleProps) {
  const { colors } = useTheme()
  const thumb = value ? colors.textOnPrimary : colors.textSecondary

  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      android_ripple={disabled ? undefined : { color: colors.text + STATE_LAYER_ALPHA, foreground: true }}
      style={[styles.target, disabled && styles.disabled]}
    >
      <View
        style={[
          styles.track,
          value ? styles.end : styles.start,
          {
            backgroundColor: value ? colors.primary : colors.card,
            borderColor: value ? colors.primary : colors.border
          }
        ]}
      >
        <View style={styles.slot}>
          <View style={[styles.thumb, value ? styles.on : styles.off, { backgroundColor: thumb }]} />
        </View>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  target: { width: 52, height: size.touch, justifyContent: "center", borderRadius: radius.pill, overflow: "hidden" },
  disabled: { opacity: 0.38 },
  track: { height: 32, borderWidth: 2, borderRadius: radius.pill },
  start: { alignItems: "flex-start" },
  end: { alignItems: "flex-end" },
  slot: { height: "100%", aspectRatio: 1, alignItems: "center", justifyContent: "center" },
  thumb: { aspectRatio: 1, borderRadius: radius.pill },
  on: { width: 24 },
  off: { width: 16 }
})
