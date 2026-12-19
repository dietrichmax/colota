/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Timeline } from "../../../history/timeline.ts"
import { EntryMark } from "./EntryMark.tsx"
import { describe, distance, duration, endOf, line, startOf } from "./entryText.ts"
import { Stats, SummaryCard } from "./SummaryCard.tsx"

type Props = {
  id: string
  title: string
  timeline: Timeline | null
  selected: number | null
  onSelect: (entry: number | null) => void
}

function recorded({ entries }: Timeline): string | null {
  const [first, last] = [entries[0], entries.at(-1)]
  return first && last ? `First point ${startOf(first)} · last point ${endOf(last)}` : null
}

export function DaySummary({ id, title, timeline, selected, onSelect }: Props) {
  return (
    <SummaryCard
      id={id}
      className="one-day"
      label="Day summary"
      title={title}
      subtitle={timeline && recorded(timeline)}
    >
      {timeline && <DayEntries timeline={timeline} selected={selected} onSelect={onSelect} />}
    </SummaryCard>
  )
}

function DayEntries({
  timeline,
  selected,
  onSelect
}: Omit<Props, "id" | "title" | "timeline"> & { timeline: Timeline }) {
  const stats = [
    { value: distance(timeline.distance), label: "distance" },
    { value: duration(timeline.moving), label: "on trips" },
    { value: timeline.points.toLocaleString(), label: timeline.points === 1 ? "point" : "points" }
  ]
  return (
    <>
      <Stats stats={stats} />
      <h3>Stays and trips</h3>
      <ol className="day-entries">
        {timeline.entries.map((entry, i) => {
          const { time, title, sub } = describe(entry)
          return (
            <li key={i}>
              <button type="button" aria-pressed={i === selected} onClick={() => onSelect(i === selected ? null : i)}>
                <span className="day-entry-time">{time}</span>
                <EntryMark entry={entry} />
                <span className="day-entry-text">
                  <span>{title}</span>
                  <span>{line(...sub)}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </>
  )
}
