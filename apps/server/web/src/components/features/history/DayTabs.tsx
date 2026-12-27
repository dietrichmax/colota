/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import "./DayTabs.css"

export type DayView = "map" | "trips"

type Props = { view: DayView; listLabel: string; onChange: (view: DayView) => void }

/** Map or list of the days on a phone, where the two don't fit side by side; wider screens show both and no tabs. */
export function DayTabs({ view, listLabel, onChange }: Props) {
  const views: [DayView, string][] = [
    ["map", "Map"],
    ["trips", listLabel]
  ]
  return (
    <div className="day-tabs" role="group" aria-label="View">
      {views.map(([value, label]) => (
        <button
          key={value}
          type="button"
          className="pressable"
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
