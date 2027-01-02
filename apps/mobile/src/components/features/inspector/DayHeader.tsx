/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native"
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react-native"
import { HeaderAction } from "../../ui/HeaderAction"
import { useTheme } from "../../../hooks/useTheme"
import { type } from "../../../styles/typography"
import { size, space, STATE_LAYER_ALPHA } from "../../../constants"
import { t } from "../../../i18n/t"
import { useTranslation } from "../../../i18n/useTranslation"

type DayHeaderProps = {
  date: Date
  onPrevious: () => void
  onNext: () => void
  onOpenPicker: () => void
  nextDisabled: boolean
}

// Keeps the chevrons in place from day to day. A longer date shrinks.
const DAY_WIDTH = 152

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

function daysBefore(date: Date, now: Date): number {
  return Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000)
}

function withYear(date: Date, now: Date): { year?: "numeric" } {
  return date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }
}

export function dayDate(date: Date, now: Date = new Date()): string {
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...withYear(date, now)
  })
}

export function dayTitle(date: Date, now: Date = new Date()): string {
  const days = daysBefore(date, now)
  if (days === 0) return t("day.today")
  if (days === 1) return t("day.yesterday")
  if (date.getFullYear() === now.getFullYear()) return dayDate(date, now)
  // No weekday, the title would get too long for a narrow phone.
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
}

export function dayLongDate(date: Date, now: Date = new Date()): string {
  return date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", ...withYear(date, now) })
}

export function DayHeader({ date, onPrevious, onNext, onOpenPicker, nextDisabled }: DayHeaderProps) {
  const { colors } = useTheme()
  const { fontScale } = useWindowDimensions()
  useTranslation()

  return (
    <View style={styles.row}>
      <View style={styles.previous}>
        <HeaderAction icon={ChevronLeft} label={t("day.previous")} onPress={onPrevious} testID="day-previous" />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("day.change", { date: dayLongDate(date) })}
        accessibilityHint={t("day.opensCalendar")}
        android_ripple={{ color: colors.text + STATE_LAYER_ALPHA }}
        onPress={onOpenPicker}
        style={[styles.day, { width: DAY_WIDTH * fontScale }]}
        testID="day-title"
      >
        <Text style={[styles.title, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit>
          {dayTitle(date)}
        </Text>
        <ChevronDown size={size.icon.sm} color={colors.textSecondary} />
      </Pressable>
      <View style={styles.next}>
        <HeaderAction
          icon={ChevronRight}
          label={t("day.next")}
          disabled={nextDisabled}
          onPress={onNext}
          testID="day-next"
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center"
  },
  previous: {
    marginStart: -space.md
  },
  next: {
    marginStart: -space.sm
  },
  day: {
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    minHeight: size.touch
  },
  title: {
    flexShrink: 1,
    ...type.heading
  }
})
