/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import type { RangeDay } from "../../../history/rangeDays.ts"
import { formatDate } from "../../../history/range.ts"
import { Button } from "../../ui/Button.tsx"
import { type EntryActionProps, MainAction } from "./EntryActions.tsx"
import { describe, distance, line, timesOf, tripsText } from "./entryText.ts"
import "../map/MapCard.css"

function MapLabel({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <>
      <p className="map-card-title">{title}</p>
      <p className="map-card-sub">{sub}</p>
      {children}
    </>
  )
}

/** Names the entry clicked on the map at that spot; its row holds the other actions. */
export function EntryLabel(actions: EntryActionProps) {
  const { entry } = actions
  const { title, sub } = describe(entry)
  return (
    <MapLabel title={title} sub={line(timesOf(entry), entry.kind === "trip" ? sub[0] : sub[1])}>
      <MainAction {...actions} />
    </MapLabel>
  )
}

export function DayLabel({ day, onOpen }: { day: RangeDay; onOpen: () => void }) {
  return (
    <MapLabel
      title={formatDate(day.date, { weekday: "short", day: "numeric", month: "short" })}
      sub={line(distance(day.timeline.distance), tripsText(day.trips))}
    >
      <Button variant="plain" onClick={onOpen}>
        Open day
      </Button>
    </MapLabel>
  )
}
