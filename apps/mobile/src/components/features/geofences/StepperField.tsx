/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native"
import { Minus, Plus } from "lucide-react-native"
import { radius } from "@colota/shared"
import { SettingRow, TextField } from "../../index"
import { size, space, STATE_LAYER_ALPHA } from "../../../constants"
import { useTheme } from "../../../hooks/useTheme"
import { useTranslation } from "../../../i18n/useTranslation"
import { stepValue, type Steps } from "../../../utils/zoneSteps"

type Props = {
  label: string
  /** Names the field for a screen reader where the label is too short to. */
  accessibilityLabel?: string
  value: string
  onChange: (value: string) => void
  unit: string
  steps: Steps
  keyboardType: "number-pad" | "numeric"
  placeholder: string
  testID: string
}

/** A number to type, with a button on each side that takes it to the next step. */
export function StepperField({
  label,
  accessibilityLabel = label,
  value,
  onChange,
  unit,
  steps,
  keyboardType,
  placeholder,
  testID
}: Props) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const current = Number(value) > 0 ? Number(value) : 0

  const button = (direction: "up" | "down") => {
    const up = direction === "up"
    const Icon = up ? Plus : Minus
    const disabled = !up && current <= steps.min
    const onPress = () => {
      const next = stepValue(current, direction, steps)
      onChange(String(next))
      AccessibilityInfo.announceForAccessibility(`${next} ${unit}`)
    }
    return (
      <View style={[styles.button, { backgroundColor: colors.well }]}>
        <Pressable
          testID={`${testID}-${direction}`}
          onPress={onPress}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={`${accessibilityLabel}, ${t(up ? "common.increase" : "common.decrease")}`}
          accessibilityState={{ disabled }}
          android_ripple={{ color: colors.text + STATE_LAYER_ALPHA }}
          style={styles.press}
        >
          <Icon size={size.icon.md} color={disabled ? colors.textDisabled : colors.text} />
        </Pressable>
      </View>
    )
  }

  return (
    <SettingRow label={label} wrap>
      <View style={styles.row}>
        {button("down")}
        <TextField
          testID={testID}
          accessibilityLabel={accessibilityLabel}
          unit={unit}
          figure
          style={styles.input}
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          keyboardType={keyboardType}
        />
        {button("up")}
      </View>
    </SettingRow>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs
  },
  button: {
    width: size.touch,
    height: size.touch,
    borderRadius: radius.sm,
    overflow: "hidden"
  },
  press: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center"
  },
  input: {
    width: size.numericField + space.lg
  }
})
