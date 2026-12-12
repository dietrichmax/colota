/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useMemo } from "react"
import { type DayBar, dayBarsOf, type Segment } from "../../../history/dayBars.ts"
import { type DateRange, formatDate } from "../../../history/range.ts"
import type { RangeDays } from "../../../history/rangeDays.ts"
import { RANGE_COLOR } from "../../../history/timeline.ts"
import { longDate } from "../../../utils/dates.ts"
import { daySub, duration } from "./entryText.ts"
import "./DayBars.css"

const HOURS = ["00", "06", "12", "18", "24"]

/** A place's name inside its segment only where it fits, about a quarter of the bar. */
const LABEL_SHARE = 0.25

type Props = { range: DateRange; found: RangeDays; selected: string | null; onSelect: (date: string | null) => void }

const placeText = (place: number) => `Place ${place}`

function SegmentMark({ segment }: { segment: Segment }) {
  const left = `${segment.from * 100}%`
  const width = `${(segment.to - segment.from) * 100}%`
  if (segment.kind === "trip") return <span className="day-bar-trip" style={{ left, width, background: RANGE_COLOR }} />
  return (
    <span className="day-bar-stay" style={{ left, width }}>
      {segment.to - segment.from >= LABEL_SHARE && placeText(segment.place)}
    </span>
  )
}

const dayName = (date: string) => formatDate(date, { weekday: "short", day: "numeric" })

function barLabel(bar: DayBar, found: RangeDays): string {
  const day = found.days.find((entry) => entry.date === bar.date)
  if (!day) return `${longDate(bar.date)}, no points`
  const longest = bar.longest ? `, longest at ${placeText(bar.longest.place)}, ${duration(bar.longest.seconds)}` : ""
  return `${longDate(bar.date)}, ${daySub(day.timeline.distance, day.trips, day.timeline.moving)}${longest}`
}

/** Each day of a range as a bar from midnight to midnight, its stays by place and its trips; a pick selects the day. */
export function DayBars({ range, found, selected, onSelect }: Props) {
  const { from, to } = range
  const bars = useMemo(() => dayBarsOf({ from, to }, found.days), [from, to, found])
  return (
    <div className="day-bars">
      <div className="day-bars-hours" aria-hidden="true">
        {HOURS.map((hour) => (
          <span key={hour}>{hour}</span>
        ))}
      </div>
      <ol>
        {bars.map((bar) => (
          <li key={bar.date}>
            <button
              type="button"
              className="day-bar"
              disabled={!bar.active}
              aria-pressed={bar.active ? bar.date === selected : undefined}
              aria-label={barLabel(bar, found)}
              onClick={() => onSelect(bar.date === selected ? null : bar.date)}
            >
              <span className="day-bar-head">
                <span className="day-bar-date">{dayName(bar.date)}</span>
                <span className="day-bar-note">
                  {bar.longest && `${duration(bar.longest.seconds)} at ${placeText(bar.longest.place)}`}
                </span>
              </span>
              <span className="day-bar-track">
                {bar.segments.map((segment, index) => (
                  <SegmentMark key={index} segment={segment} />
                ))}
              </span>
            </button>
          </li>
        ))}
      </ol>
      <div className="day-bars-legend" aria-hidden="true">
        <span>
          <span className="day-bar-stay" /> Places
        </span>
        <span>
          <span className="day-bar-trip" style={{ background: RANGE_COLOR }} /> Trips
        </span>
      </div>
    </div>
  )
}
