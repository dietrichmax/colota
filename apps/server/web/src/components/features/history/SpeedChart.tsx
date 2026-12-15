/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { KeyboardEvent, MouseEvent, Ref } from "react"
import { zoneOf } from "../../../history/points.ts"
import { nearestIndex, type speedProfile } from "../../../history/speedProfile.ts"
import type { TripEntry } from "../../../history/timeline.ts"
import { Card } from "../../ui/Card.tsx"
import { Rows } from "../../ui/Rows.tsx"
import { clock } from "./entryText.ts"
import { averageSpeed, speed } from "./tripText.ts"
import "./SpeedChart.css"

const AXIS = [1, 2 / 3, 1 / 3, 0]
const TIMES = [0, 0.25, 0.5, 0.75, 1]
const PAGE = 10

type Props = {
  entry: TripEntry
  speeds: ReturnType<typeof speedProfile>
  hovered: number | null
  onHover: (index: number | null) => void
  /** The trip's point picked on the chart or the map, by its index, which a click or the arrow keys move and Escape lets go. */
  pinned: number | null
  onPin: (index: number | null) => void
  /** Why a split can't go at the picked point, read out with it. */
  pinNote?: string | null
  ref?: Ref<HTMLDivElement>
}

/** The trip's speed as a line, which also picks one of its points. */
export function SpeedChart({
  entry,
  speeds: { values, max, derived, speeds },
  hovered,
  onHover,
  pinned,
  onPin,
  pinNote,
  ref
}: Props) {
  const { trip } = entry
  const points = trip.locations
  const zone = zoneOf(points[0].point)
  const last = values.length - 1
  const low = Math.min(...values)
  const range = Math.max(...values) - low || 1
  const top = (value: number) => (1 - (value - low) / range) * 100
  const line = values.map((value, i) => `${i ? "L" : "M"}${i} ${top(value)}`).join("")
  const shareAt = (event: MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
  }
  const indexAt = (event: MouseEvent<HTMLDivElement>) => Math.round(shareAt(event) * last)
  const left = hovered === null ? 0 : (hovered / last) * 100
  const span = trip.endTime - trip.startTime || 1
  const pin = pinned === null ? null : points[pinned]
  const pinSpeed = pinned === null ? null : speeds[pinned]
  const steps: Record<string, (from: number) => number> = {
    ArrowRight: (from) => from + 1,
    ArrowUp: (from) => from + 1,
    ArrowLeft: (from) => from - 1,
    ArrowDown: (from) => from - 1,
    PageUp: (from) => from + PAGE,
    PageDown: (from) => from - PAGE,
    Home: () => 0,
    End: () => points.length - 1
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && pinned !== null) {
      event.preventDefault()
      return onPin(null)
    }
    const step = steps[event.key]
    if (!step) return
    event.preventDefault()
    onPin(Math.min(points.length - 1, Math.max(0, step(pinned ?? 0))))
  }
  const label = `average ${speed(averageSpeed(entry))}, maximum ${speed(max)}`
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
            ref={ref}
            className="speed-chart-plot"
            role="slider"
            tabIndex={0}
            aria-label={`Point on the trip. Speed ${label}`}
            aria-valuemin={0}
            aria-valuemax={points.length - 1}
            aria-valuenow={pinned ?? 0}
            aria-valuetext={
              pin
                ? [clock(pin.timestamp, zone), pinSpeed === null ? null : speed(pinSpeed), pinNote]
                    .filter(Boolean)
                    .join(", ")
                : "None picked"
            }
            onKeyDown={onKeyDown}
            onClick={(event) => onPin(nearestIndex(points, shareAt(event)))}
            onPointerDown={(event) => onHover(indexAt(event))}
            onPointerMove={(event) => onHover(indexAt(event))}
            onPointerLeave={() => onHover(null)}
            onPointerCancel={() => onHover(null)}
          >
            <svg viewBox={`0 0 ${last} 100`} preserveAspectRatio="none">
              <path className="speed-chart-area" d={`${line}L${last} 100L0 100Z`} />
              <path className="speed-chart-line" d={line} />
            </svg>
            {pin && (
              <span
                className="speed-chart-pin"
                style={{ left: `${((pin.timestamp - trip.startTime) / span) * 100}%` }}
              />
            )}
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
