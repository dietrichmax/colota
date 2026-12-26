/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { daysBetween, type DateRange, daysSoFar, presetLabel, unitOf, weekNumber } from "../../../history/range.ts"
import type { RangeDays } from "../../../history/rangeDays.ts"
import { Button } from "../../ui/Button.tsx"
import { distance, duration } from "./entryText.ts"
import { RangeRows } from "./RangeRows.tsx"
import { dayRows, monthRows } from "./rangeRowsOf.ts"
import { Stats, SummaryCard } from "./SummaryCard.tsx"

type Props = {
  id: string
  range: DateRange
  today: string
  found: RangeDays | null
  selected: string | null
  onSelect: (date: string | null) => void
  onOpenDay: (date: string) => void
  onOpenMonth: (month: string) => void
}

/** The totals of a range, as the app's summary shows a period, over its days, or a year's months. */
export function RangeSummary({ id, range, today, found, selected, onSelect, onOpenDay, onOpenMonth }: Props) {
  const unit = unitOf(range)
  const oneLine = daysBetween(range.from, range.to) >= 7
  return (
    <SummaryCard
      id={id}
      label="Summary"
      subtitle={unit === "week" ? `Week ${weekNumber(range.from)}` : presetLabel(range, today)}
    >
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
          {unit === "year" ? (
            <>
              <h2>Months</h2>
              <RangeRows rows={monthRows(range, found)} onPress={onOpenMonth} />
            </>
          ) : (
            <>
              <h2>Days</h2>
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
            </>
          )}
        </>
      )}
    </SummaryCard>
  )
}
