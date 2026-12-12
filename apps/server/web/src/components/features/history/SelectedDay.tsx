/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { RangeDay } from "../../../history/rangeDays.ts"
import { Button } from "../../ui/Button.tsx"
import { longDate } from "../../../utils/dates.ts"
import { daySub } from "./entryText.ts"
import "./SelectedEntry.css"

/** The day picked in a range, named over the map with the way into it. */
export function SelectedDay({ day, onOpen }: { day: RangeDay; onOpen: () => void }) {
  return (
    <div className="selected-entry floating" id="selected-entry" tabIndex={-1}>
      <div>
        <p className="selected-entry-title">{longDate(day.date)}</p>
        <p className="selected-entry-sub">{daySub(day.timeline.distance, day.trips, day.timeline.moving)}</p>
      </div>
      <Button variant="plain" onClick={onOpen}>
        Open day
      </Button>
    </div>
  )
}
