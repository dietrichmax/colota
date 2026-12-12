/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useMemo } from "react"
import { type DateRange, formatDate } from "../../../history/range.ts"
import type { RangeDays } from "../../../history/rangeDays.ts"
import { RANGE_COLOR } from "../../../history/timeline.ts"
import { monthsOf } from "../../../history/yearMonths.ts"
import { daySub, distance } from "./entryText.ts"
import "./DayBars.css"

type Props = { range: DateRange; found: RangeDays; onOpen: (month: string) => void }

const monthName = (month: string) => formatDate(month, { month: "long" })
const daysText = (days: number) => (days === 1 ? "1 day" : `${days} days`)

/** Each month of a year as a bar of its distance against the year's longest month; a pick opens the month. */
export function MonthBars({ range, found, onOpen }: Props) {
  const months = useMemo(() => monthsOf(range, found.days), [range, found])
  const longest = Math.max(...months.map((month) => month.distance))
  return (
    <div className="day-bars">
      <ol>
        {months.map((month) => (
          <li key={month.month}>
            <button
              type="button"
              className="day-bar"
              disabled={month.days === 0}
              aria-label={
                month.days
                  ? `${monthName(month.month)}, ${daySub(month.distance, month.trips, month.moving)}, ${daysText(month.days)}`
                  : `${monthName(month.month)}, no points`
              }
              onClick={() => onOpen(month.month)}
            >
              <span className="day-bar-head">
                <span className="day-bar-date">{monthName(month.month)}</span>
                <span className="day-bar-note">
                  {month.days > 0 && `${distance(month.distance)} · ${daysText(month.days)}`}
                </span>
              </span>
              <span className="day-bar-track">
                {longest > 0 && month.distance > 0 && (
                  <span
                    className="day-bar-trip"
                    style={{ left: 0, width: `${(month.distance / longest) * 100}%`, background: RANGE_COLOR }}
                  />
                )}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  )
}
