/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type DateRange, daysSoFar, presetLabel, unitOf } from "../../../history/range.ts"
import type { RangeDays } from "../../../history/rangeDays.ts"
import { DayBars } from "./DayBars.tsx"
import { MonthBars } from "./MonthBars.tsx"
import { distance, duration } from "./entryText.ts"
import { Stats, SummaryCard } from "./SummaryCard.tsx"

type Props = {
  id: string
  range: DateRange
  today: string
  found: RangeDays | null
  selected: string | null
  onSelect: (date: string | null) => void
  onOpenMonth: (month: string) => void
}

/** The totals of a range, as the app's summary shows a period, over its days as bars, or a year's months. */
export function RangeSummary({ id, range, today, found, selected, onSelect, onOpenMonth }: Props) {
  return (
    <SummaryCard id={id} label="Summary" subtitle={presetLabel(range, today)}>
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
          {unitOf(range) === "year" ? (
            <>
              <h2>Months</h2>
              <MonthBars range={range} found={found} onOpen={onOpenMonth} />
            </>
          ) : (
            <>
              <h2>Days</h2>
              <DayBars range={range} found={found} selected={selected} onSelect={onSelect} />
            </>
          )}
        </>
      )}
    </SummaryCard>
  )
}
