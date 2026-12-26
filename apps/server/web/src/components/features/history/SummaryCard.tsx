/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import { Card } from "../../ui/Card.tsx"
import "./DaySummary.css"

type Props = {
  id: string
  label: string
  subtitle: string | null
  /** Null while loading, which shows placeholder lines. */
  children: ReactNode | null
}

/** The list beside the map: the stats and entries of the dates above it, or placeholder lines while they load. */
export function SummaryCard({ id, label, subtitle, children }: Props) {
  return (
    <aside className="day-summary" id={id} aria-label={label}>
      <Card>
        {subtitle && <p className="day-subtitle">{subtitle}</p>}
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

const withSmallUnits = (value: string) =>
  value.split(/(\p{L}+)/u).map((part, i) => (i % 2 ? <small key={i}>{part}</small> : part))

/** Three numbers side by side, their units set smaller. */
export function Stats({ stats }: { stats: { value: string; label: string }[] }) {
  return (
    <dl className="day-stats">
      {stats.map(({ value, label }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{withSmallUnits(value)}</dd>
        </div>
      ))}
    </dl>
  )
}
