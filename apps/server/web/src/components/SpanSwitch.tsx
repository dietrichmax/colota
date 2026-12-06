/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type DateRange, type Span, unitOf } from "../history/range.ts"
import { CheckIcon } from "./icons.tsx"
import "./SpanSwitch.css"

const SPANS: { span: Span; label: string }[] = [
  { span: "day", label: "Day" },
  { span: "week", label: "Week" },
  { span: "month", label: "Month" }
]

type Props = { range: DateRange; onPick: (span: Span) => void }

/** Day, Week or Month around the shown dates; a custom range presses none. Year waits for summaries. */
export function SpanSwitch({ range, onPick }: Props) {
  const unit = unitOf(range)
  return (
    <div className="span-switch" role="group" aria-label="Show">
      {SPANS.map(({ span, label }) => (
        <button key={span} type="button" aria-pressed={unit === span} onClick={() => unit !== span && onPick(span)}>
          {unit === span && <CheckIcon />}
          {label}
        </button>
      ))}
      <button type="button" disabled title="Coming later">
        Year
      </button>
    </div>
  )
}
