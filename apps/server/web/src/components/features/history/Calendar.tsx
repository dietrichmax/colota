/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react"
import {
  addDays,
  addMonths,
  type DateRange,
  EARLIEST_DATE,
  endOfMonth,
  formatDate,
  startOfMonth,
  startOfWeek
} from "../../../history/range.ts"
import { dayMark } from "../../../history/dayMark.ts"
import { usePointDays } from "../../../hooks/usePointDays.ts"
import { MonthPane, YearPane } from "./CalendarPanes.tsx"
import { IconButton } from "../../ui/IconButton.tsx"
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from "../../ui/icons.tsx"
import "./Calendar.css"

type Props = {
  /** The days with points of each month looked at, filled in here; null until the picker first opens. */
  keptDays: Map<string, Set<string>> | null
  /** What to draw as chosen: a disc at each end and a band between. */
  marked: DateRange | null
  today: string
  /** The date that holds the focus when the calendar opens, and the month it shows whenever this changes. */
  start: string
  isDisabled: (date: string) => boolean
  onPick: (date: string) => void
  /** The day under the pointer or the focus, to draw a range before its last day is picked. */
  onHover?: (date: string) => void
}

// 2024-01-01 was a Monday, where the app's weeks start too.
const WEEKDAYS = Array.from({ length: 7 }, (_, i) => addDays("2024-01-01", i))

function weeksOf(month: string): (string | null)[][] {
  const last = endOfMonth(month)
  const weeks: (string | null)[][] = []
  for (let monday = startOfWeek(month); monday <= last; monday = addDays(monday, 7)) {
    weeks.push(
      WEEKDAYS.map((_, i) => addDays(monday, i)).map((date) => (date.slice(0, 7) === month.slice(0, 7) ? date : null))
    )
  }
  return weeks
}

/** The same day of the month in `month`, or its last day where it has fewer. */
function inMonth(date: string, month: string): string {
  const day = `${month.slice(0, 8)}${date.slice(8)}`
  return day > endOfMonth(month) ? endOfMonth(month) : day
}

const moveMonth = (date: string, months: number) => inMonth(date, addMonths(date, months))

const KEYS: Record<string, (date: string) => string> = {
  ArrowLeft: (date) => addDays(date, -1),
  ArrowRight: (date) => addDays(date, 1),
  ArrowUp: (date) => addDays(date, -7),
  ArrowDown: (date) => addDays(date, 7),
  Home: (date) => startOfWeek(date),
  End: (date) => addDays(startOfWeek(date), 6),
  PageUp: (date) => moveMonth(date, -1),
  PageDown: (date) => moveMonth(date, 1)
}

/**
 * A month grid as in the app: weeks from Monday, the chosen days as discs and a band, today bold in a ring, a dot under
 * a day with points.
 */
export function Calendar({ keptDays, marked, today, start, isDisabled, onPick, onHover }: Props) {
  const [focus, setFocus] = useState(start)
  // The header walks up a level as in the app: days to years, a year to its months, a month back to days.
  const [pane, setPane] = useState<{ kind: "days" } | { kind: "years" } | { kind: "months"; year: number }>({
    kind: "days"
  })
  // True at first, so the start date takes the focus once the calendar shows.
  const moved = useRef(true)
  const grid = useRef<HTMLTableElement>(null)
  const title = useId()
  const month = startOfMonth(focus)
  const pointDays = usePointDays(keptDays, month)
  const reachable = (date: string) => (date > today ? today : date < EARLIEST_DATE ? EARLIEST_DATE : date)

  const [shownStart, setShownStart] = useState(start)
  if (start !== shownStart) {
    setShownStart(start)
    setFocus(start)
    setPane({ kind: "days" })
  }

  useEffect(() => {
    if (!moved.current) return
    moved.current = false
    grid.current?.querySelector<HTMLButtonElement>(`[data-date="${focus}"]`)?.focus()
  }, [focus, pane.kind])

  function onKeyDown(event: KeyboardEvent) {
    const move = KEYS[event.key]
    if (!move) return
    event.preventDefault()
    moved.current = true
    const next =
      event.shiftKey && event.key.startsWith("Page") ? moveMonth(focus, event.key === "PageUp" ? -12 : 12) : move(focus)
    setFocus(reachable(next))
  }

  const single = marked !== null && marked.from === marked.to
  const cellClass = (date: string) => {
    if (!marked || single || date < marked.from || date > marked.to) return undefined
    if (date === marked.from) return "range-start"
    if (date === marked.to) return "range-end"
    return "in-range"
  }

  return (
    <div className="calendar">
      <div className="calendar-head">
        {pane.kind === "days" && (
          <IconButton
            label="Previous month"
            onClick={() => setFocus(reachable(moveMonth(focus, -1)))}
            disabled={month <= EARLIEST_DATE}
          >
            <ChevronLeftIcon />
          </IconButton>
        )}
        <button
          type="button"
          className="pressable calendar-title"
          aria-label={
            pane.kind === "days"
              ? `Choose a year and month, ${formatDate(month, { month: "long", year: "numeric" })}`
              : pane.kind === "months"
                ? `Choose a year, ${pane.year}`
                : "Back to the days"
          }
          aria-expanded={pane.kind !== "days"}
          onClick={() =>
            setPane(
              pane.kind === "months" ? { kind: "years" } : pane.kind === "years" ? { kind: "days" } : { kind: "years" }
            )
          }
        >
          <span id={title} aria-live="polite">
            {pane.kind === "months"
              ? pane.year
              : formatDate(month, pane.kind === "years" ? { year: "numeric" } : { month: "long", year: "numeric" })}
          </span>
          <ChevronDownIcon />
        </button>
        {pane.kind === "days" && (
          <IconButton
            label="Next month"
            onClick={() => setFocus(reachable(moveMonth(focus, 1)))}
            disabled={month >= startOfMonth(today)}
          >
            <ChevronRightIcon />
          </IconButton>
        )}
      </div>
      {pane.kind === "years" && (
        <YearPane
          today={today}
          shown={Number(focus.slice(0, 4))}
          onPick={(year) => setPane({ kind: "months", year })}
        />
      )}
      {pane.kind === "months" && (
        <MonthPane
          today={today}
          year={pane.year}
          shown={focus}
          onPick={(picked) => {
            const date = inMonth(focus, picked)
            moved.current = true
            setFocus(reachable(date))
            setPane({ kind: "days" })
          }}
        />
      )}
      {pane.kind === "days" && (
        <table ref={grid} role="grid" aria-labelledby={title} onKeyDown={onKeyDown}>
          <thead>
            <tr>
              {WEEKDAYS.map((day) => (
                <th key={day} scope="col" abbr={formatDate(day, { weekday: "long" })}>
                  {formatDate(day, { weekday: "narrow" })}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeksOf(month).map((week) => (
              <tr key={week.find(Boolean)}>
                {week.map((date, i) => {
                  if (!date) return <td key={i} />
                  const chosen = marked !== null && (date === marked.from || date === marked.to)
                  const mark = dayMark(date, today, pointDays)
                  return (
                    <td key={date} className={cellClass(date)} aria-selected={chosen}>
                      <button
                        type="button"
                        data-date={date}
                        tabIndex={date === focus ? 0 : -1}
                        className={["pressable", chosen && "chosen", date === today && "today", mark]
                          .filter(Boolean)
                          .join(" ")}
                        aria-label={
                          formatDate(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) +
                          (date === today ? ", today" : "") +
                          (mark === "empty" ? ", no points" : "")
                        }
                        aria-current={date === today ? "date" : undefined}
                        aria-disabled={isDisabled(date) || undefined}
                        onFocus={() => {
                          setFocus(date)
                          onHover?.(date)
                        }}
                        onMouseEnter={() => onHover?.(date)}
                        onClick={() => !isDisabled(date) && onPick(date)}
                      >
                        {Number(date.slice(8))}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
