/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import type { Entry, Timeline } from "../../../history/timeline.ts"
import { CheckIcon } from "../../ui/icons.tsx"
import { Stats } from "../../ui/Stats.tsx"
import { EntryMark } from "./EntryMark.tsx"
import { describe, distance, duration, HOUR12, line } from "./entryText.ts"
import { HistoryRow } from "./HistoryRow.tsx"
import { SummaryCard } from "./SummaryCard.tsx"

type Props = {
  timeline: Timeline | null
  selected: number | null
  onSelect: (entry: number | null) => void
  /** What the selected entry's row holds. */
  actions: ReactNode
  /** What an entry's row shows under its text, such as photos. */
  below: (entry: Entry) => ReactNode
}

export function DaySummary({ timeline, ...list }: Props) {
  return <SummaryCard label="Day summary">{timeline && <DayEntries timeline={timeline} {...list} />}</SummaryCard>
}

function DayEntries({
  timeline,
  selected,
  onSelect,
  actions,
  below
}: Omit<Props, "timeline"> & { timeline: Timeline }) {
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
            <HistoryRow
              key={i}
              picked={picked}
              onPress={() => onSelect(picked ? null : i)}
              below={below(entry)}
              actions={actions}
            >
              <span className="day-entry-time">{time}</span>
              <EntryMark entry={entry} picked={picked} />
              <span className="history-row-text">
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
