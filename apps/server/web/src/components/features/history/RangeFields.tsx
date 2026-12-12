/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { CustomRange } from "../../../history/customRange.ts"
import { EARLIEST_DATE } from "../../../history/range.ts"
import { TextField } from "../../ui/TextField.tsx"

type Props = { custom: CustomRange; today: string; onChange: (custom: CustomRange, typed: string) => void }

/** The two ends of a custom range as date fields, so they can be typed as well as picked. */
export function RangeFields({ custom, today, onChange }: Props) {
  const field = (end: "first" | "last", label: string) => (
    <TextField
      label={label}
      type="date"
      min={EARLIEST_DATE}
      max={today}
      value={custom[end]}
      onChange={(event) => onChange({ ...custom, [end]: event.target.value, hovered: null }, event.target.value)}
    />
  )
  return (
    <div className="range-fields">
      {field("first", "Start date")}
      {field("last", "End date")}
    </div>
  )
}
