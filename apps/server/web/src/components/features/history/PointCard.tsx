/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useId } from "react"
import { Button } from "../../ui/Button.tsx"
import "../map/MapCard.css"

type Props = {
  time: string
  speed: string | null
  /** Why a split can't go at the point. */
  blocked: string | null
  /** Missing while the trip edits load or when they can't be read. */
  onSplit?: () => void
  onClose: () => void
}

/** The trip's point picked on the map or the chart, named over the map with Split here or why a split can't go there. */
export function PointCard({ time, speed, blocked, onSplit, onClose }: Props) {
  const id = useId()
  return (
    <div
      className="map-card floating"
      role="group"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-sub`}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose()
      }}
    >
      <div className="map-card-text">
        <p className="map-card-title" id={`${id}-title`}>
          Point at {time}
        </p>
        <p className="map-card-sub" id={`${id}-sub`}>
          {blocked ?? speed}
        </p>
      </div>
      {onSplit && !blocked && (
        <div className="map-card-actions">
          <Button variant="plain" onClick={onSplit}>
            Split here
          </Button>
        </div>
      )}
    </div>
  )
}
