/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import { Card } from "../../ui/Card.tsx"
import "./DaySummary.css"

type Props = {
  label: string
  /** Null while loading, which shows placeholder lines. */
  children: ReactNode | null
}

/** The list beside the map: the stats and entries of the dates above it, or placeholder lines while they load. */
export function SummaryCard({ label, children }: Props) {
  return (
    <aside aria-label={label}>
      <Card>
        {children ?? (
          <div className="day-skeleton" aria-hidden="true">
            {Array.from({ length: 6 }, (_, i) => (
              <span key={i} />
            ))}
          </div>
        )}
      </Card>
    </aside>
  )
}

/** Three numbers side by side, which stay in sight and can be pulled when a phone's sheet is down. */
export function Stats({ stats }: { stats: { value: string; label: string }[] }) {
  return (
    <dl className="day-stats" data-grip>
      {stats.map(({ value, label }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
