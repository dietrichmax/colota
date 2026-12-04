/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useRef } from "react"
import { shift, shortDate, today } from "./dates.ts"
import { IconButton } from "./IconButton.tsx"
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from "./icons.tsx"
import "./DayPicker.css"

type Props = { date: string; onChange: (date: string) => void }

/** The day as a pill between previous and next; the pill opens the browser's own date picker. */
export function DayPicker({ date, onChange }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const last = today()

  return (
    <div className="day-picker">
      <IconButton label="Previous day" onClick={() => onChange(shift(date, -1))}>
        <ChevronLeftIcon />
      </IconButton>
      <span className="day-picker-pill">
        <button type="button" aria-label={`Pick a day, ${shortDate(date)}`} onClick={() => input.current!.showPicker()}>
          <CalendarIcon />
          {shortDate(date)}
        </button>
        <input
          ref={input}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          value={date}
          max={last}
          onChange={(event) => event.target.value && onChange(event.target.value)}
        />
      </span>
      <IconButton label="Next day" onClick={() => onChange(shift(date, 1))} disabled={date >= last}>
        <ChevronRightIcon />
      </IconButton>
    </div>
  )
}
