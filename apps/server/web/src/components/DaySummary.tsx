/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Timeline } from "../history/timeline.ts"
import { Card } from "./Card.tsx"
import { EntryMark } from "./EntryMark.tsx"
import { describe, distance, duration, endOf, startOf } from "./entryText.ts"
import "./DaySummary.css"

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

const withSmallUnits = (value: string) =>
  value.split(/(\p{L}+)/u).map((part, i) => (i % 2 ? <small key={i}>{part}</small> : part))

export function DaySummary({ id, title, timeline, selected, onSelect }: Props) {
  const subtitle = timeline && recorded(timeline)
  return (
    <aside className="day-summary" id={id} aria-label="Day summary">
      <Card>
        <div>
          <h2>{title}</h2>
          {subtitle && <p className="day-subtitle">{subtitle}</p>}
        </div>
        {timeline ? (
          <DayEntries timeline={timeline} selected={selected} onSelect={onSelect} />
        ) : (
          <div className="day-skeleton" aria-hidden="true">
            {Array.from({ length: 6 }, (_, i) => (
              <span key={i} />
            ))}
          </div>
        )}
      </Card>
    </aside>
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
      <dl className="day-stats">
        {stats.map(({ value, label }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{withSmallUnits(value)}</dd>
          </div>
        ))}
      </dl>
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
                  <span>{sub}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </>
  )
}
