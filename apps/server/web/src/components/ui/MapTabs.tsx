/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import "./MapTabs.css"

export type MapView = "map" | "list"

type Props = { view: MapView; listLabel: string; onChange: (view: MapView) => void }

export function MapTabs({ view, listLabel, onChange }: Props) {
  const views: [MapView, string][] = [
    ["map", "Map"],
    ["list", listLabel]
  ]
  return (
    <div className="map-tabs" role="group" aria-label="View">
      {views.map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          aria-controls={`view-${value}`}
          onClick={() => onChange(value)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
