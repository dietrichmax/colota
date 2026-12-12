/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type DateRange, type Span, unitOf } from "../../../history/range.ts"
import { ChipGroup } from "../../ui/ChipGroup.tsx"
import "./SpanSwitch.css"

const SPANS: { value: Span; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "year", label: "Year" }
]

type Props = { range: DateRange; onPick: (span: Span) => void }

/** Day, Week, Month or Year around the shown dates; a custom range presses none. */
export function SpanSwitch({ range, onPick }: Props) {
  const unit = unitOf(range)
  return (
    <ChipGroup
      className="span-switch"
      label="Show"
      options={SPANS}
      value={unit === "days" ? null : unit}
      onPick={onPick}
    />
  )
}
