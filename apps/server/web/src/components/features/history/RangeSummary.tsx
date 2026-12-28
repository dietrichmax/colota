/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { daysBetween, type DateRange, unitOf } from "../../../history/range.ts"
import type { RangeDays } from "../../../history/rangeDays.ts"
import { Button } from "../../ui/Button.tsx"
import { Stats } from "../../ui/Stats.tsx"
import { distance, duration } from "./entryText.ts"
import { RangeRows } from "./RangeRows.tsx"
import { dayRows, monthRows } from "./rangeRowsOf.ts"
import { SummaryCard } from "./SummaryCard.tsx"

type Props = {
  range: DateRange
  found: RangeDays | null
  selected: string | null
  onSelect: (date: string | null) => void
  onOpenDay: (date: string) => void
  onOpenMonth: (month: string) => void
}

/** The totals of a range, as the app's summary shows a period, over its days, or a year's months. */
export function RangeSummary({ range, found, selected, onSelect, onOpenDay, onOpenMonth }: Props) {
  const unit = unitOf(range)
  const oneLine = daysBetween(range.from, range.to) >= 7
  return (
    <SummaryCard label="Summary">
      {found && (
        <>
          <Stats
            stats={[
              { value: distance(found.distance), label: "distance" },
              { value: duration(found.moving), label: "on trips" },
              { value: found.days.length.toLocaleString(), label: found.days.length === 1 ? "day" : "days" }
            ]}
          />
          {unit === "year" ? (
            <RangeRows rows={monthRows(range, found)} onPress={onOpenMonth} />
          ) : (
            <RangeRows
              rows={dayRows(range, found, oneLine)}
              oneLine={oneLine}
              picked={selected}
              onPress={(date) => onSelect(date === selected ? null : date)}
              actions={
                <Button variant="plain" onClick={() => onOpenDay(selected!)}>
                  Open day
                </Button>
              }
            />
          )}
        </>
      )}
    </SummaryCard>
  )
}
