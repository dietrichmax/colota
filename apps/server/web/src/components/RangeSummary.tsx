/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type DateRange, daysSoFar, presetLabel, spanOf } from "../history/range.ts"
import type { RangeDays } from "../history/rangeDays.ts"
import { DayBars } from "./DayBars.tsx"
import { distance, duration } from "./entryText.ts"
import { Stats, SummaryCard } from "./SummaryCard.tsx"

type Props = {
  id: string
  range: DateRange
  today: string
  found: RangeDays | null
  selected: string | null
  onSelect: (date: string | null) => void
}

/** The totals of a range, as the app's summary shows a period, over its days as bars. */
export function RangeSummary({ id, range, today, found, selected, onSelect }: Props) {
  const label = presetLabel(range, today)
  const span = spanOf(range, today)
  return (
    <SummaryCard id={id} label="Summary" title={label ?? span} subtitle={label && span}>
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
          <h3>Days</h3>
          <DayBars range={range} found={found} selected={selected} onSelect={onSelect} />
        </>
      )}
    </SummaryCard>
  )
}
