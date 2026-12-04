/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { zoneOf } from "../history/points.ts"
import { type Entry, type Timeline, tripColor } from "../history/timeline.ts"
import { Card } from "./Card.tsx"
import "./DaySummary.css"

const clock = (at: number, zone: string) =>
  new Date(at * 1000).toLocaleTimeString(undefined, { timeStyle: "short", timeZone: zone })

function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

const distance = (meters: number) =>
  meters < 1000
    ? `${Math.round(meters)} m`
    : `${(meters / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} km`

function describe(entry: Entry) {
  if (entry.kind === "stay") {
    return {
      time: clock(entry.start, entry.startZone),
      title: "Stay",
      sub: `until ${clock(entry.end, entry.endZone)} · ${duration(entry.end - entry.start)}`
    }
  }
  const { trip } = entry
  return {
    time: clock(trip.startTime, zoneOf(trip.locations[0].point)),
    title: `Trip ${trip.index}`,
    sub: `${distance(trip.distance)} · ${duration(trip.endTime - trip.startTime)}`
  }
}

type Props = {
  title: string
  timeline: Timeline | null
  selected: number | null
  onSelect: (entry: number | null) => void
}

export function DaySummary({ title, timeline, selected, onSelect }: Props) {
  return (
    <aside className="day-summary" aria-label="Day summary">
      <Card>
        <h2>{title}</h2>
        {timeline ? (
          <DayEntries timeline={timeline} selected={selected} onSelect={onSelect} />
        ) : (
          <p className="day-quiet" role="status">
            Loading…
          </p>
        )}
      </Card>
    </aside>
  )
}

function DayEntries({ timeline, selected, onSelect }: Omit<Props, "title" | "timeline"> & { timeline: Timeline }) {
  if (!timeline.entries.length) return <p className="day-quiet">Nothing was recorded on this day.</p>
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
            <dd>{value}</dd>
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
                <span className="day-entry-mark">
                  {entry.kind === "trip" ? (
                    <span className="day-entry-trip" style={{ background: tripColor(entry.trip) }} />
                  ) : (
                    <span className="day-entry-stay" />
                  )}
                </span>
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
