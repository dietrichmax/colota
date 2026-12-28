/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useId } from "react"
import { Button } from "../../ui/Button.tsx"
import { CloseIcon } from "../../ui/icons.tsx"
import { IconButton } from "../../ui/IconButton.tsx"
import "../map/MapCard.css"

type Props = {
  time: string
  /** The point's speed, or why a split can't go there. */
  sub: string | null
  /** Missing where a split can't go, while the trip edits load or when they can't be read. */
  onSplit?: () => void
  onTrash: () => void
  onClose: () => void
}

/** The trip's point picked on the map or the chart, named over the map with the way to start a new trip there. */
export function PointCard({ time, sub, onSplit, onTrash, onClose }: Props) {
  const id = useId()
  return (
    <div
      className="map-card floating"
      role="group"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-sub`}
      onKeyDown={(event) => event.key === "Escape" && onClose()}
    >
      <div className="map-card-text">
        <p className="map-card-title" id={`${id}-title`}>
          Point at {time.replace(/\s/g, "\u00a0")}
        </p>
        <p className="map-card-sub" id={`${id}-sub`}>
          {sub}
        </p>
      </div>
      <IconButton label="Close" onClick={onClose}>
        <CloseIcon />
      </IconButton>
      <div className="map-card-actions">
        {onSplit && (
          <Button variant="plain" onClick={onSplit}>
            Start a new trip here
          </Button>
        )}
        <Button variant="plain" onClick={onTrash}>
          Move point to trash
        </Button>
      </div>
    </div>
  )
}
