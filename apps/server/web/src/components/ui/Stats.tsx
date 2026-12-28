/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import "./Stats.css"

/** Three numbers side by side, which stay in sight and can be pulled when a phone's sheet is down. */
export function Stats({ stats }: { stats: { value: string; label: string }[] }) {
  return (
    <dl className="stats" data-grip>
      {stats.map(({ value, label }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
