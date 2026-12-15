/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { zoneOf } from "../../../history/points.ts"
import type { speedBars } from "../../../history/speedBars.ts"
import type { TripEntry } from "../../../history/timeline.ts"
import { Card } from "../../ui/Card.tsx"
import { Rows } from "../../ui/Rows.tsx"
import { clock, endOf, startOf } from "./entryText.ts"
import { averageSpeed, speed } from "./tripText.ts"
import "./SpeedChart.css"

type Props = { entry: TripEntry; speeds: ReturnType<typeof speedBars> }

export function SpeedChart({ entry, speeds: { bars, max, derived } }: Props) {
  const { trip } = entry
  const middle = clock(Math.round((trip.startTime + trip.endTime) / 2), zoneOf(trip.locations[0].point))
  return (
    <Rows titled label="Speed" action={<span className="speed-chart-max">max {speed(max)}</span>} bare>
      <Card>
        <div className="speed-chart">
          <div
            className="speed-chart-bars"
            role="img"
            aria-label={`Speed over the trip, average ${speed(averageSpeed(entry))}, maximum ${speed(max)}`}
          >
            {bars.map((bar, i) => (
              <span key={i} style={{ height: `${(bar / max) * 100}%` }} />
            ))}
          </div>
          <div className="speed-chart-times">
            <span>{startOf(entry)}</span>
            <span>{middle}</span>
            <span>{endOf(entry)}</span>
          </div>
        </div>
        {derived && <p className="card-text speed-chart-note">Calculated from time and distance</p>}
      </Card>
    </Rows>
  )
}
