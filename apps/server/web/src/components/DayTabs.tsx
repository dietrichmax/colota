/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import "./DayTabs.css"

export type DayView = "map" | "trips"

const VIEWS: [DayView, string][] = [
  ["map", "Map"],
  ["trips", "Trips"]
]

/** Map or list of the day on a phone, where the two don't fit side by side; wider screens show both and no tabs. */
export function DayTabs({ view, onChange }: { view: DayView; onChange: (view: DayView) => void }) {
  return (
    <div className="day-tabs" role="group" aria-label="Show the day as">
      {VIEWS.map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          aria-controls={`day-view-${value}`}
          onClick={() => onChange(value)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
