/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { RangeDay } from "../../../history/rangeDays.ts"
import { Button } from "../../ui/Button.tsx"
import { longDate } from "../../../utils/dates.ts"
import { MapCard } from "../map/MapCard.tsx"
import { daySub } from "./entryText.ts"

/** The day picked in a range, named over the map with the way into it. */
export function SelectedDay({ day, onOpen, onClose }: { day: RangeDay; onOpen: () => void; onClose: () => void }) {
  return (
    <MapCard
      id="selected-entry"
      tabIndex={-1}
      onClose={onClose}
      actions={
        <Button variant="plain" onClick={onOpen}>
          Open day
        </Button>
      }
    >
      <div className="map-card-text">
        <p className="map-card-title">{longDate(day.date)}</p>
        <p className="map-card-sub">{daySub(day.timeline.distance, day.trips, day.timeline.moving)}</p>
      </div>
    </MapCard>
  )
}
