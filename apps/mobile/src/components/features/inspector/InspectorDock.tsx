/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { LayoutChangeEvent, Pressable, ScrollView, StyleSheet, Text, View } from "react-native"
import { Check, MapPin, MapPinOff, Route, type LucideIcon } from "lucide-react-native"
import { radius } from "@colota/shared"
import { useTheme } from "../../../hooks/useTheme"
import { HIT_SLOP_MD, size, space, STATE_LAYER_ALPHA } from "../../../constants"
import { fonts, fontSizes } from "../../../styles/typography"
import { formatDistance, formatTime } from "../../../utils/geo"
import { stayLabel, type TimelineEntry } from "../../../utils/timeline"
import { Divider } from "../../ui/Divider"
import { ListItem } from "../../ui/ListItem"
import { MapDock } from "../../ui/MapDock"
import { StateLine } from "../../ui/StateLine"
import { PointCard, type PointCardProps } from "./PointCard"
import { StayCard, type StayCardProps } from "./StayCard"
import { StayRing } from "./StayRow"
import { TripRow, TripSwatch } from "./TripRow"
import { t } from "../../../i18n/t"

export type DockEmptyAction = {
  icon: LucideIcon
  label: string
  sub: string
  onPress: () => void
}

export type DockContent =
  | {
      kind: "legend"
      entries: TimelineEntry[]
      focusedTripIndex: number | null
      onFocusTrip: (index: number | null) => void
      pickedStay: StayCardProps | null
      onPickStay: (key: number | null) => void
    }
  | { kind: "points"; count: number; startTime: number; endTime: number }
  | ({ kind: "point" } & PointCardProps)
  | ({ kind: "stay" } & StayCardProps)
  | { kind: "empty"; title: string; hint: string; action?: DockEmptyAction }

type InspectorDockProps = {
  content: DockContent
  left: number
  right: number
  maxHeight: number
  onLayout?: (event: LayoutChangeEvent) => void
}

type DockChipProps = {
  testID: string
  label: string
  time: string
  selected: boolean
  onPress: () => void
  children: React.ReactNode
}

function DockChip({ testID, label, time, selected, onPress, children }: DockChipProps) {
  const { colors } = useTheme()
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      android_ripple={{ color: colors.text + STATE_LAYER_ALPHA }}
      hitSlop={HIT_SLOP_MD}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: selected ? colors.primaryContainer : colors.well }]}
    >
      {children}
      <Text
        style={[
          styles.chipLabel,
          selected && styles.chipLabelSelected,
          { color: selected ? colors.onPrimaryContainer : colors.text }
        ]}
      >
        {time}
      </Text>
    </Pressable>
  )
}

function Legend({
  entries,
  focusedTripIndex,
  onFocusTrip,
  pickedStay,
  onPickStay
}: Extract<DockContent, { kind: "legend" }>) {
  const { colors } = useTheme()
  const trips = entries.flatMap((entry) => (entry.kind === "trip" ? [entry.trip] : []))
  const focused = trips.find((trip) => trip.index === focusedTripIndex) ?? null
  const pickedKey = pickedStay?.stay.key ?? null
  const first = trips[0]
  const last = trips[trips.length - 1]
  const distance = trips.reduce((sum, trip) => sum + trip.distance, 0)

  return (
    <>
      {pickedStay ? (
        <StayCard {...pickedStay} />
      ) : focused ? (
        <TripRow
          trip={focused}
          index={focused.index}
          selected
          selecting
          onPress={() => onFocusTrip(null)}
          onLongPress={() => {}}
          testID="dock-focused-trip"
        />
      ) : (
        <StateLine
          icon={Route}
          iconColor={colors.textSecondary}
          label={t("history.trips", { count: trips.length, n: trips.length })}
          caption={`${formatTime(first.startTime)} - ${formatTime(last.endTime)} · ${formatDistance(distance)}`}
          testID="dock-legend"
        />
      )}
      <Divider tight />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.strip}
        contentContainerStyle={styles.stripContent}
        testID="dock-trip-strip"
      >
        {entries.map((entry) => {
          if (entry.kind === "trip") {
            const { trip } = entry
            const time = formatTime(trip.startTime)
            const selected = trip.index === focusedTripIndex
            return (
              <DockChip
                key={`trip-${trip.index}`}
                testID={`dock-trip-${trip.index}`}
                label={t("dock.tripStarts", { index: trip.index, time })}
                time={time}
                selected={selected}
                onPress={() => onFocusTrip(selected ? null : trip.index)}
              >
                {selected ? (
                  <Check size={size.icon.sm} color={colors.onPrimaryContainer} strokeWidth={2} />
                ) : (
                  <TripSwatch index={trip.index} />
                )}
              </DockChip>
            )
          }
          const { stay } = entry
          const selected = stay.key === pickedKey
          return (
            <DockChip
              key={`stay-${stay.key}`}
              testID={`dock-stay-${stay.key}`}
              label={stayLabel(stay)}
              time={formatTime(stay.from.timestamp ?? 0)}
              selected={selected}
              onPress={() => onPickStay(selected ? null : stay.key)}
            >
              <StayRing number={stay.number} />
            </DockChip>
          )
        })}
      </ScrollView>
    </>
  )
}

function DockBody({ content }: { content: DockContent }) {
  const { colors } = useTheme()

  switch (content.kind) {
    case "legend":
      return <Legend {...content} />
    case "points": {
      const { count, startTime, endTime } = content
      const points = t("history.points", { count, n: count.toLocaleString() })
      return (
        <StateLine
          icon={MapPin}
          iconColor={colors.textSecondary}
          label={t("history.noTrips.title")}
          caption={`${points} · ${formatTime(startTime)} - ${formatTime(endTime)}`}
          testID="dock-points"
        />
      )
    }
    case "point":
      return <PointCard {...content} />
    case "stay":
      return <StayCard {...content} />
    case "empty": {
      const { title, hint, action } = content
      return (
        <>
          <StateLine
            icon={MapPinOff}
            iconColor={colors.textSecondary}
            label={title}
            caption={hint}
            testID="dock-empty"
          />
          {action && (
            <>
              <Divider tight inset />
              <ListItem
                icon={action.icon}
                label={action.label}
                sub={action.sub}
                onPress={action.onPress}
                testID="dock-empty-action"
              />
            </>
          )}
        </>
      )
    }
  }
}

export function InspectorDock({ content, left, right, maxHeight, onLayout }: InspectorDockProps) {
  return (
    <View style={[styles.dock, { left, right }]} onLayout={onLayout} testID="inspector-dock">
      <MapDock maxHeight={maxHeight}>
        <DockBody content={content} />
      </MapDock>
    </View>
  )
}

const styles = StyleSheet.create({
  dock: {
    position: "absolute",
    bottom: space.lg
  },
  // The strip scrolls edge to edge inside the card, so it cancels the card's inset the way a row does.
  strip: {
    marginHorizontal: -space.lg
  },
  stripContent: {
    flexDirection: "row",
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm
  },
  chip: {
    overflow: "hidden",
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    minHeight: size.chip,
    borderRadius: radius.sm,
    paddingVertical: space.xs,
    paddingHorizontal: space.md
  },
  chipLabel: {
    fontSize: fontSizes.caption,
    ...fonts.medium,
    fontVariant: ["tabular-nums"]
  },
  chipLabelSelected: {
    ...fonts.semiBold
  }
})
