/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type DateRange, daysSoFar, presetLabel, spanOf } from "../history/range.ts"
import type { RangeDays } from "../history/rangeDays.ts"
import { longDate } from "./dates.ts"
import { daySub, distance, duration } from "./entryText.ts"
import { Stats, SummaryCard } from "./SummaryCard.tsx"

type Props = {
  id: string
  range: DateRange
  today: string
  found: RangeDays | null
  selected: string | null
  onSelect: (date: string | null) => void
}

/** The totals of a range and the days that hold points, newest first, as the app's summary lists a period. */
export function RangeSummary({ id, range, today, found, selected, onSelect }: Props) {
  const label = presetLabel(range, today)
  const span = spanOf(range, today)
  return (
    <SummaryCard id={id} label="Summary" title={label ?? span} subtitle={label && span}>
      {found && (
        <>
          <Stats
            stats={[
              { value: distance(found.distance), label: "distance" },
              { value: duration(found.moving), label: "on trips" },
              // A phone in a zone ahead of the browser can already have points on the browser's tomorrow.
              {
                value: `${found.days.length} of ${Math.max(found.days.length, daysSoFar(range, today))}`,
                label: "active days"
              }
            ]}
          />
          <h3>Days</h3>
          <ol className="day-entries">
            {found.days.map((day) => (
              <li key={day.date}>
                <button
                  type="button"
                  aria-pressed={day.date === selected}
                  onClick={() => onSelect(day.date === selected ? null : day.date)}
                >
                  <span className="day-entry-text">
                    <span>{longDate(day.date)}</span>
                    <span>{daySub(day.timeline.distance, day.trips, day.timeline.moving)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
    </SummaryCard>
  )
}
