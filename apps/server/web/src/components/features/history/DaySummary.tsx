/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import type { Timeline } from "../../../history/timeline.ts"
import { CheckIcon } from "../../ui/icons.tsx"
import { EntryMark } from "./EntryMark.tsx"
import { describe, distance, duration, HOUR12, line } from "./entryText.ts"
import { HistoryRow } from "./HistoryRow.tsx"
import { Stats, SummaryCard } from "./SummaryCard.tsx"

type Props = {
  id: string
  timeline: Timeline | null
  selected: number | null
  onSelect: (entry: number | null) => void
  /** What the selected entry's row holds. */
  actions: ReactNode
}

export function DaySummary({ id, timeline, ...list }: Props) {
  return (
    <SummaryCard id={id} label="Day summary">
      {timeline && <DayEntries timeline={timeline} {...list} />}
    </SummaryCard>
  )
}

function DayEntries({
  timeline,
  selected,
  onSelect,
  actions
}: Omit<Props, "id" | "timeline"> & { timeline: Timeline }) {
  const trips = timeline.entries.filter((entry) => entry.kind === "trip").length
  const stats = [
    { value: distance(timeline.distance), label: "distance" },
    { value: duration(timeline.moving), label: "on trips" },
    { value: trips.toLocaleString(), label: trips === 1 ? "trip" : "trips" }
  ]
  return (
    <>
      <Stats stats={stats} />
      <ol className="history-rows day-entries" data-hour12={HOUR12}>
        {timeline.entries.map((entry, i) => {
          const { time, title, sub } = describe(entry)
          const picked = i === selected
          return (
            <HistoryRow key={i} picked={picked} onPress={() => onSelect(picked ? null : i)} actions={actions}>
              <span className="day-entry-time">{time}</span>
              <EntryMark entry={entry} picked={picked} />
              <span className="day-entry-text">
                <span>{title}</span>
                <span>{line(...sub)}</span>
              </span>
              {picked && <CheckIcon />}
            </HistoryRow>
          )
        })}
      </ol>
    </>
  )
}
