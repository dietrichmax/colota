/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { PointerEvent } from "react"
import { zoneOf } from "../../../history/points.ts"
import type { speedProfile } from "../../../history/speedProfile.ts"
import type { TripEntry } from "../../../history/timeline.ts"
import { Card } from "../../ui/Card.tsx"
import { Rows } from "../../ui/Rows.tsx"
import { clock } from "./entryText.ts"
import { averageSpeed, speed } from "./tripText.ts"
import "./SpeedChart.css"

const AXIS = [1, 2 / 3, 1 / 3, 0]
const TIMES = [0, 0.25, 0.5, 0.75, 1]

type Props = {
  entry: TripEntry
  speeds: ReturnType<typeof speedProfile>
  hovered: number | null
  onHover: (index: number | null) => void
}

export function SpeedChart({ entry, speeds: { values, max, derived }, hovered, onHover }: Props) {
  const { trip } = entry
  const zone = zoneOf(trip.locations[0].point)
  const last = values.length - 1
  const low = Math.min(...values)
  const range = Math.max(...values) - low || 1
  const top = (value: number) => (1 - (value - low) / range) * 100
  const line = values.map((value, i) => `${i ? "L" : "M"}${i} ${top(value)}`).join("")
  const indexAt = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return Math.round(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * last)
  }
  const left = hovered === null ? 0 : (hovered / last) * 100
  return (
    <Rows titled label="Speed" action={<span className="speed-chart-max">max {speed(max)}</span>} bare>
      <Card>
        <div className="speed-chart">
          <div className="speed-chart-axis" aria-hidden="true">
            {AXIS.map((share) => (
              <span key={share}>{speed(low + share * range)}</span>
            ))}
          </div>
          <div
            className="speed-chart-plot"
            role="img"
            aria-label={`Speed over the trip, average ${speed(averageSpeed(entry))}, maximum ${speed(max)}`}
            onPointerDown={(event) => onHover(indexAt(event))}
            onPointerMove={(event) => onHover(indexAt(event))}
            onPointerLeave={() => onHover(null)}
            onPointerCancel={() => onHover(null)}
          >
            <svg viewBox={`0 0 ${last} 100`} preserveAspectRatio="none">
              <path className="speed-chart-area" d={`${line}L${last} 100L0 100Z`} />
              <path className="speed-chart-line" d={line} />
            </svg>
            {hovered !== null && (
              <>
                <span className="speed-chart-cursor" style={{ left: `${left}%` }} />
                <span className="speed-chart-dot" style={{ left: `${left}%`, top: `${top(values[hovered])}%` }} />
                <span className="speed-chart-value" style={{ left: `${left}%`, transform: `translateX(-${left}%)` }}>
                  {speed(values[hovered])}
                </span>
              </>
            )}
          </div>
          <div className="speed-chart-times">
            {TIMES.map((share) => (
              <span key={share}>
                {clock(Math.round(trip.startTime + share * (trip.endTime - trip.startTime)), zone)}
              </span>
            ))}
          </div>
        </div>
        {derived && <p className="card-text speed-chart-note">Calculated from time and distance</p>}
      </Card>
    </Rows>
  )
}
