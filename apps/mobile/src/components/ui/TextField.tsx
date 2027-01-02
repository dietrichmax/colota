/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useRef, useState } from "react"
import { View, Text, TextInput, Pressable, StyleSheet, StyleProp, ViewStyle } from "react-native"
import type { TextInputProps, TextInputInstance } from "react-native"
import { Eye, EyeOff, CircleAlert, ChevronRight } from "lucide-react-native"
import { useTheme } from "../../hooks/useTheme"
import { useTranslation } from "../../i18n/useTranslation"
import { fontSizes, fonts } from "../../styles/typography"
import { size, space, HIT_SLOP_MD, STATE_LAYER_ALPHA } from "../../constants"
import { radius } from "@colota/shared"
import { FieldMessage } from "./FieldMessage"

/**
 * Distance from the outer edge to the text. The outline is thicker on focus and on error, so the
 * padding shrinks by the same amount or the text jumps sideways as you tap in.
 */
const FIELD_INSET = 15

/** The three-line box a pasted token or note needs, which one touch target does not give it. */
const MULTILINE_MIN_HEIGHT = 80

type BaseProps = Omit<TextInputProps, "style" | "editable" | "secureTextEntry"> & {
  error?: string | boolean
  disabled?: boolean
  secure?: boolean
  mono?: boolean
  /** For numbers: digits of one width, centered unless a unit follows. */
  figure?: boolean
  /** Shown after the value, inside the box. */
  unit?: string
  style?: StyleProp<ViewStyle>
  testID?: string
}

type TextFieldProps = BaseProps &
  ({ label: string; accessibilityLabel?: string } | { label?: undefined; accessibilityLabel: string })

export function TextField({
  label,
  accessibilityLabel,
  error,
  disabled = false,
  secure = false,
  mono = false,
  figure = false,
  unit,
  style,
  testID,
  onFocus,
  onBlur,
  multiline = false,
  ...inputProps
}: TextFieldProps) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const [focused, setFocused] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const input = useRef<TextInputInstance>(null)

  const name = [label ?? accessibilityLabel, unit].filter(Boolean).join(", ")
  const borderWidth = error || (focused && !disabled) ? 2 : 1
  const borderColor = error ? colors.error : disabled ? colors.divider : focused ? colors.primary : colors.border
  const RevealIcon = revealed ? EyeOff : Eye
  const labelColor = disabled ? colors.textDisabled : focused ? colors.primary : colors.textSecondary

  return (
    <View style={style}>
      {label ? <Text style={[styles.label, { color: labelColor }]}>{label}</Text> : null}
      <View
        testID={testID ? `${testID}-box` : undefined}
        style={[
          styles.box,
          multiline && styles.boxMultiline,
          {
            borderWidth,
            borderColor,
            paddingHorizontal: FIELD_INSET - borderWidth
          }
        ]}
      >
        <TextInput
          ref={input}
          testID={testID}
          editable={!disabled}
          secureTextEntry={secure && !revealed}
          accessibilityLabel={typeof error === "string" ? `${name}, ${error}` : name}
          placeholderTextColor={colors.textLight}
          onFocus={(e) => {
            setFocused(true)
            onFocus?.(e)
          }}
          onBlur={(e) => {
            setFocused(false)
            onBlur?.(e)
          }}
          multiline={multiline}
          numberOfLines={multiline ? undefined : 1}
          style={[
            styles.input,
            mono && styles.mono,
            figure && styles.figure,
            figure && !unit && styles.centered,
            multiline && styles.multiline,
            { color: disabled ? colors.textDisabled : colors.text }
          ]}
          {...inputProps}
        />
        {unit ? (
          <Text
            onPress={() => input.current?.focus()}
            accessible={false}
            importantForAccessibility="no"
            style={[styles.unit, { color: disabled ? colors.textDisabled : colors.textSecondary }]}
          >
            {unit}
          </Text>
        ) : null}
        {secure ? (
          <Pressable
            testID={testID ? `${testID}-reveal` : undefined}
            onPressIn={() => setRevealed(true)}
            onPressOut={() => setRevealed(false)}
            disabled={disabled}
            hitSlop={HIT_SLOP_MD}
            accessibilityRole="button"
            accessibilityLabel={t("common.holdToShow", { label: name })}
          >
            <RevealIcon size={size.icon.md} color={disabled ? colors.textDisabled : colors.textSecondary} />
          </Pressable>
        ) : error ? (
          <CircleAlert
            size={size.icon.md}
            color={colors.error}
            accessibilityElementsHidden
            importantForAccessibility="no"
          />
        ) : null}
      </View>
      {typeof error === "string" ? <FieldMessage variant="error">{error}</FieldMessage> : null}
    </View>
  )
}

type SelectFieldProps = {
  label: string
  value?: string
  placeholder: string
  onPress: () => void
  error?: string
  testID?: string
}

/** A field for a value picked on another screen: filled like a button, since a tap opens the picker. */
export function SelectField({ label, value, placeholder, onPress, error, testID }: SelectFieldProps) {
  const { colors } = useTheme()
  const borderWidth = error ? 2 : 0

  return (
    <View>
      <Text style={[styles.label, { color: colors.textSecondary }]}>{label}</Text>
      <View
        testID={testID ? `${testID}-box` : undefined}
        style={[styles.selectBox, { borderWidth, borderColor: colors.error, backgroundColor: colors.well }]}
      >
        <Pressable
          testID={testID}
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={[label, value ?? placeholder, error].filter(Boolean).join(", ")}
          android_ripple={{ color: colors.text + STATE_LAYER_ALPHA }}
          style={[styles.select, { paddingHorizontal: FIELD_INSET - borderWidth }]}
        >
          <Text numberOfLines={1} style={[styles.input, { color: value ? colors.text : colors.textLight }]}>
            {value ?? placeholder}
          </Text>
          <ChevronRight size={size.icon.md} color={colors.textSecondary} />
        </Pressable>
      </View>
      {error ? <FieldMessage variant="error">{error}</FieldMessage> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  label: {
    fontSize: fontSizes.description,
    ...fonts.medium,
    marginBottom: space.sm
  },
  box: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: size.touch,
    borderRadius: radius.sm
  },
  input: {
    flex: 1,
    paddingVertical: 0,
    paddingHorizontal: 0,
    textAlignVertical: "center",
    fontSize: fontSizes.input,
    ...fonts.regular
  },
  mono: {
    fontFamily: "monospace"
  },
  figure: {
    ...fonts.medium,
    fontVariant: ["tabular-nums"]
  },
  centered: {
    textAlign: "center"
  },
  unit: {
    fontSize: fontSizes.input,
    ...fonts.regular
  },
  selectBox: {
    borderRadius: radius.sm,
    overflow: "hidden"
  },
  select: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: size.touch
  },
  boxMultiline: {
    alignItems: "flex-start",
    minHeight: MULTILINE_MIN_HEIGHT,
    paddingVertical: space.md
  },
  multiline: {
    textAlignVertical: "top"
  }
})
