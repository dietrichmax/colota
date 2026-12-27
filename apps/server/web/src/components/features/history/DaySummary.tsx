/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import type { Timeline } from "../../../history/timeline.ts"
import { CheckIcon } from "../../ui/icons.tsx"
import { EntryMark } from "./EntryMark.tsx"
import { describe, distance, duration, endOf, line, startOf } from "./entryText.ts"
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

function recorded({ entries }: Timeline): string | null {
  const [first, last] = [entries[0], entries.at(-1)]
  return first && last ? `Recorded from ${startOf(first)} to ${endOf(last)}` : null
}

export function DaySummary({ id, timeline, ...list }: Props) {
  return (
    <SummaryCard id={id} label="Day summary" subtitle={timeline && recorded(timeline)}>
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
  const stats = [
    { value: distance(timeline.distance), label: "distance" },
    { value: duration(timeline.moving), label: "on trips" },
    { value: timeline.points.toLocaleString(), label: timeline.points === 1 ? "point" : "points" }
  ]
  return (
    <>
      <Stats stats={stats} />
      <h2>Stays and trips</h2>
      <ol className="history-rows day-entries">
        {timeline.entries.map((entry, i) => {
          const { time, title, sub } = describe(entry)
          const picked = i === selected
          return (
            <HistoryRow key={i} picked={picked} onPress={() => onSelect(picked ? null : i)} actions={actions}>
              <span className="day-entry-time">{time}</span>
              <EntryMark entry={entry} />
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
