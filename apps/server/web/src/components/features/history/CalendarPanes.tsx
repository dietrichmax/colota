/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useRef } from "react"
import { EARLIEST_DATE, formatDate } from "../../../history/range.ts"

const EARLIEST_YEAR = Number(EARLIEST_DATE.slice(0, 4))

type YearProps = { today: string; shown: number; onPick: (year: number) => void }

/** The years newest first, opened on the one in view, as in the app. */
export function YearPane({ today, shown, onPick }: YearProps) {
  const current = useRef<HTMLButtonElement>(null)
  const latest = Number(today.slice(0, 4))
  useEffect(() => {
    current.current?.scrollIntoView({ block: "center" })
    current.current?.focus()
  }, [])
  return (
    <div className="calendar-pane calendar-years">
      {Array.from({ length: latest - EARLIEST_YEAR + 1 }, (_, i) => latest - i).map((year) => (
        <button
          key={year}
          ref={year === shown ? current : undefined}
          type="button"
          className="pressable"
          aria-current={year === shown ? "true" : undefined}
          onClick={() => onPick(year)}
        >
          {year}
        </button>
      ))}
    </div>
  )
}

type MonthProps = { today: string; year: number; shown: string; onPick: (month: string) => void }

/** The months of a year; those still to come can't be picked. */
export function MonthPane({ today, year, shown, onPick }: MonthProps) {
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => first.current?.focus(), [])
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}-01`)
  const current = months.find((month) => month.slice(0, 7) === shown.slice(0, 7)) ?? months[0]
  return (
    <div className="calendar-pane calendar-months">
      {months.map((month) => (
        <button
          key={month}
          ref={month === current ? first : undefined}
          type="button"
          className="pressable"
          aria-current={month.slice(0, 7) === shown.slice(0, 7) ? "true" : undefined}
          aria-label={formatDate(month, { month: "long", year: "numeric" })}
          disabled={month > today}
          onClick={() => onPick(month)}
        >
          {formatDate(month, { month: "short" })}
        </button>
      ))}
    </div>
  )
}
