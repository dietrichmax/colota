/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Ref } from "react"
import { zoneOf } from "../../../history/points.ts"
import type { speedProfile } from "../../../history/speedProfile.ts"
import type { TripEntry } from "../../../history/timeline.ts"
import type { SplitBlocked } from "../../../../../../../packages/shared/src/trips.ts"
import { Button } from "../../ui/Button.tsx"
import { clock } from "./entryText.ts"
import { SpeedChart } from "./SpeedChart.tsx"
import { speed, SPLIT_BLOCKED } from "./tripText.ts"
import "./TripSpeed.css"

type Props = {
  entry: TripEntry
  speeds: ReturnType<typeof speedProfile>
  hasChart: boolean
  hovered: number | null
  onHover: (index: number | null) => void
  /** The trip's point picked on the chart or the map, by its index. */
  pinned: number | null
  onPin: (index: number) => void
  /** Why no trip can start at the picked point. */
  blocked: SplitBlocked | null
  /** Left out while the trip edits can't be read. */
  onSplit?: () => void
  onTrash: () => void
  chart: Ref<HTMLDivElement>
}

/** The trip's speed under its map, with the picked point's time and speed and what can be done with it. */
export function TripSpeed({ blocked, onSplit, onTrash, hasChart, chart, ...plot }: Props) {
  const { entry, speeds, pinned } = plot
  const point = pinned === null ? null : entry.trip.locations[pinned]
  if (!hasChart && !point) return null
  const pointSpeed = pinned === null ? null : speeds.speeds[pinned]
  const at = point && [clock(point.timestamp, zoneOf(point.point)), ...(pointSpeed === null ? [] : [speed(pointSpeed)])]
  const reason = blocked && SPLIT_BLOCKED[blocked]
  return (
    <section className="trip-speed" aria-labelledby="trip-speed-title">
      <div className="trip-speed-head">
        <h2 id="trip-speed-title">{hasChart ? "Speed" : "Point"}</h2>
        <p className="side-note">{at ? `at ${at.join(", ")}` : `max ${speed(speeds.max)}`}</p>
      </div>
      {hasChart && <SpeedChart {...plot} ref={chart} pinText={at && [...at, ...(reason ? [reason] : [])].join(", ")} />}
      {point && (
        <div className="trip-point">
          {reason && <p className="side-note">{reason}</p>}
          <div className="trip-point-actions">
            {onSplit && !blocked && (
              <Button variant="plain" onClick={onSplit}>
                Start a new trip here
              </Button>
            )}
            <Button variant="plain" onClick={onTrash}>
              Move point to trash
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
