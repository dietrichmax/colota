/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { ScrollView, StyleSheet } from "react-native"
import { Card } from "../../ui/Card"
import { Divider } from "../../ui/Divider"
import { StayRow } from "./StayRow"
import { TripRow } from "./TripRow"
import { space } from "../../../constants"
import type { TimelineEntry } from "../../../utils/timeline"

type TimelineListProps = {
  entries: TimelineEntry[]
  selected: Set<number>
  onToggle: (index: number) => void
  onEnterSelection: (index: number) => void
  onOpenTrip: (index: number) => void
  /** Shows the stay on the map; not offered while trips are selected. */
  onPickStay: (key: number) => void
}

export function TimelineList({
  entries,
  selected,
  onToggle,
  onEnterSelection,
  onOpenTrip,
  onPickStay
}: TimelineListProps) {
  if (entries.length === 0) return null
  const selecting = selected.size > 0

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Card rows>
        {entries.map((entry, i) => (
          <React.Fragment key={entry.kind === "trip" ? `trip-${entry.trip.index}` : `stay-${entry.stay.key}`}>
            {i > 0 && <Divider tight inset />}
            {entry.kind === "trip" ? (
              <TripRow
                trip={entry.trip}
                index={entry.trip.index}
                selected={selected.has(entry.trip.index)}
                selecting={selecting}
                onPress={() => (selecting ? onToggle(entry.trip.index) : onOpenTrip(entry.trip.index))}
                onLongPress={() => (selecting ? onToggle(entry.trip.index) : onEnterSelection(entry.trip.index))}
                testID={`trip-row-${entry.trip.index}`}
              />
            ) : (
              <StayRow
                stay={entry.stay}
                disabled={selecting}
                onPress={() => onPickStay(entry.stay.key)}
                testID={`stay-row-${entry.stay.key}`}
              />
            )}
          </React.Fragment>
        ))}
      </Card>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    paddingBottom: space.xxl
  }
})
