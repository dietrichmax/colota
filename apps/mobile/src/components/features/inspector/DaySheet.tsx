/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useRef, useState } from "react"
import { Pressable, StyleSheet, Text, View } from "react-native"
import { ChevronRight } from "lucide-react-native"
import { useTheme } from "../../../hooks/useTheme"
import type { useMapSheet } from "../../../hooks/useMapSheet"
import { fontSizes, fonts, lineHeights } from "../../../styles/typography"
import { size, space, STATE_LAYER_ALPHA } from "../../../constants"
import { formatDistance } from "../../../utils/geo"
import { useTranslation } from "../../../i18n/useTranslation"
import { MapSheet, type Span } from "../../ui/MapSheet"
import { dayDate, dayTitle } from "./DayHeader"
import { TimelineList, type TimelineListProps } from "./TimelineList"

type DaySheetProps = Omit<TimelineListProps, "onRowLayout"> & {
  sheet: ReturnType<typeof useMapSheet>
  date: Date
  trips: number
  distance: number
  points: number
  onOpenPoints: () => void
  /** The next day is loading: the rows stay visible but can't be pressed. */
  busy: boolean
}

export function DaySheet({ sheet, date, trips, distance, points, onOpenPoints, busy, ...list }: DaySheetProps) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const { openKey, selected } = list
  const selecting = selected.size > 0

  // Kept for closed rows too, or the list would scroll to its top before it shows the opened one.
  const spans = useRef(new Map<string, Span>())
  const [, setOpenSpan] = useState<Span | null>(null)
  const onRowLayout = (key: string, span: Span) => {
    spans.current.set(key, span)
    // The row is taller once its button shows.
    if (key === openKey) setOpenSpan(span)
  }

  return (
    <MapSheet
      sheet={sheet}
      reveal={(openKey && spans.current.get(openKey)) || null}
      header={
        <View style={styles.header} pointerEvents="box-none">
          <View style={styles.figures} pointerEvents="none">
            <Text style={[styles.summary, { color: colors.text }]} testID="day-summary">
              {trips > 0
                ? t("history.summary", { count: trips, n: trips, distance: formatDistance(distance) })
                : t("history.noTrips.title")}
            </Text>
            {dayTitle(date) !== dayDate(date) && (
              <Text style={[styles.date, { color: colors.textSecondary }]}>{dayDate(date)}</Text>
            )}
          </View>
          <Pressable
            accessibilityRole="button"
            android_ripple={{ color: colors.text + STATE_LAYER_ALPHA }}
            disabled={busy || selecting}
            onPress={onOpenPoints}
            style={styles.points}
            testID="day-points"
          >
            <Text style={[styles.pointsLabel, { color: selecting ? colors.textDisabled : colors.text }]}>
              {t("history.points", { count: points, n: points.toLocaleString() })}
            </Text>
            <ChevronRight size={size.icon.sm} color={selecting ? colors.textDisabled : colors.textSecondary} />
          </Pressable>
        </View>
      }
    >
      <View style={styles.list} pointerEvents={busy ? "none" : "auto"}>
        <TimelineList {...list} onRowLayout={onRowLayout} />
      </View>
    </MapSheet>
  )
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingStart: space.lg,
    paddingBottom: space.sm
  },
  figures: {
    flex: 1
  },
  summary: {
    fontSize: fontSizes.label,
    ...fonts.semiBold
  },
  date: {
    fontSize: fontSizes.description,
    lineHeight: lineHeights.description,
    ...fonts.regular,
    marginTop: space.xxs
  },
  points: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    minHeight: size.touch,
    paddingHorizontal: space.lg
  },
  pointsLabel: {
    fontSize: fontSizes.body,
    ...fonts.semiBold,
    fontVariant: ["tabular-nums"]
  },
  list: {
    paddingHorizontal: space.lg
  }
})
