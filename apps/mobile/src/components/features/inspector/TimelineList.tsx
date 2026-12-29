/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { View } from "react-native"
import { Card } from "../../ui/Card"
import { Divider } from "../../ui/Divider"
import type { Span } from "../../ui/MapSheet"
import { StayRow, type StayActions } from "./StayRow"
import { TripRow } from "./TripRow"
import type { Stay, TimelineEntry } from "../../../utils/timeline"

export type TimelineListProps = {
  entries: TimelineEntry[]
  /** `rowKey` of the picked trip or stay. */
  openKey: string | null
  /** Null clears the pick. */
  onFocusTrip: (index: number | null) => void
  onPickStay: (key: number | null) => void
  onOpenTrip: (index: number) => void
  stayActions: (stay: Stay) => StayActions
  /** Trips selected by long press. While there are any, a press toggles a trip and stays are disabled. */
  selected: Set<number>
  onToggle: (index: number) => void
  onEnterSelection: (index: number) => void
  onRowLayout: (key: string, span: Span) => void
}

export const tripRowKey = (index: number) => `trip-${index}`
export const stayRowKey = (key: number) => `stay-${key}`

const rowKey = (entry: TimelineEntry) =>
  entry.kind === "trip" ? tripRowKey(entry.trip.index) : stayRowKey(entry.stay.key)

export function TimelineList({
  entries,
  openKey,
  onFocusTrip,
  onPickStay,
  onOpenTrip,
  stayActions,
  selected,
  onToggle,
  onEnterSelection,
  onRowLayout
}: TimelineListProps) {
  const selecting = selected.size > 0

  return (
    <Card rows>
      {entries.map((entry, i) => {
        const key = rowKey(entry)
        const open = key === openKey
        return (
          <View
            key={key}
            onLayout={({ nativeEvent: { layout } }) =>
              onRowLayout(key, { top: layout.y, bottom: layout.y + layout.height })
            }
          >
            {i > 0 && !open && rowKey(entries[i - 1]) !== openKey && <Divider tight inset />}
            {entry.kind === "trip" ? (
              <TripRow
                trip={entry.trip}
                selected={selected.has(entry.trip.index)}
                selecting={selecting}
                open={open}
                onPress={() => (selecting ? onToggle(entry.trip.index) : onFocusTrip(open ? null : entry.trip.index))}
                onLongPress={() => (selecting ? onToggle(entry.trip.index) : onEnterSelection(entry.trip.index))}
                onOpenDetail={() => onOpenTrip(entry.trip.index)}
              />
            ) : (
              <StayRow
                stay={entry.stay}
                disabled={selecting}
                open={open}
                onPress={() => onPickStay(open ? null : entry.stay.key)}
                actions={stayActions(entry.stay)}
              />
            )}
          </View>
        )
      })}
    </Card>
  )
}
