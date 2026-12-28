/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { CSSProperties, KeyboardEvent, MouseEvent, Ref } from "react"
import { zoneOf } from "../../../history/points.ts"
import { nearestIndex, type speedProfile } from "../../../history/speedProfile.ts"
import { tripColor, type TripEntry } from "../../../history/timeline.ts"
import { clock } from "./entryText.ts"
import { averageSpeed, speed, speedAxis } from "./tripText.ts"
import "./SpeedChart.css"

const TIMES = [0, 0.25, 0.5, 0.75, 1]
const PAGE = 10

type Props = {
  entry: TripEntry
  speeds: ReturnType<typeof speedProfile>
  hovered: number | null
  onHover: (index: number | null) => void
  /** The trip's point picked on the chart or the map, by its index, which a click or the arrow keys move. */
  pinned: number | null
  onPin: (index: number) => void
  /** The picked point as the slider reads it out. */
  pinText: string | null
  ref?: Ref<HTMLDivElement>
}

/** The trip's speed as a line in the trip's colour, which also picks one of its points. */
export function SpeedChart({
  entry,
  speeds: { values, max, derived },
  hovered,
  onHover,
  pinned,
  onPin,
  pinText,
  ref
}: Props) {
  const { trip } = entry
  const points = trip.locations
  const zone = zoneOf(points[0].point)
  const last = values.length - 1
  const axis = speedAxis(Math.max(...values))
  const highest = axis[axis.length - 1]
  const top = (value: number) => (1 - (value * 3.6) / highest) * 100
  const line = values.map((value, i) => `${i ? "L" : "M"}${i} ${top(value)}`).join("")
  const shareAt = (event: MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
  }
  const indexAt = (event: MouseEvent<HTMLDivElement>) => Math.round(shareAt(event) * last)
  const left = hovered === null ? 0 : (hovered / last) * 100
  const span = trip.endTime - trip.startTime || 1
  const pin = pinned === null ? null : (points[pinned].timestamp - trip.startTime) / span
  /** The line's height at a share of the trip's time. */
  const lineAt = (share: number) => {
    const at = Math.min(Math.floor(share * last), last - 1)
    return top(values[at] + (values[at + 1] - values[at]) * (share * last - at))
  }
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
    const step = steps[event.key]
    if (!step) return
    event.preventDefault()
    onPin(Math.min(points.length - 1, Math.max(0, step(pinned ?? 0))))
  }
  return (
    <div className="speed-chart" style={{ "--trip-color": tripColor(trip) } as CSSProperties}>
      <div className="speed-chart-axis" aria-hidden="true">
        {axis.map((value) => (
          <span key={value}>{value.toLocaleString()}</span>
        ))}
      </div>
      <div
        ref={ref}
        className="speed-chart-plot"
        role="slider"
        tabIndex={0}
        aria-label={`Point on the trip. Speed average ${speed(averageSpeed(entry))}, maximum ${speed(max)}`}
        aria-valuemin={0}
        aria-valuemax={points.length - 1}
        aria-valuenow={pinned ?? 0}
        aria-valuetext={pinText ?? "None picked"}
        onKeyDown={onKeyDown}
        onClick={(event) => onPin(nearestIndex(points, shareAt(event)))}
        onPointerDown={(event) => onHover(indexAt(event))}
        onPointerMove={(event) => onHover(indexAt(event))}
        onPointerLeave={() => onHover(null)}
        onPointerCancel={() => onHover(null)}
      >
        <svg viewBox={`0 0 ${last} 100`} preserveAspectRatio="none">
          {axis.map((value) => (
            <path key={value} className="speed-chart-grid" d={`M0 ${top(value / 3.6)}H${last}`} />
          ))}
          <path className="speed-chart-area" d={`${line}L${last} 100L0 100Z`} />
          <path className="speed-chart-line" d={line} />
        </svg>
        {pin !== null && (
          <>
            <span className="speed-chart-pin" style={{ left: `${pin * 100}%` }} />
            <span className="speed-chart-ring" style={{ left: `${pin * 100}%`, top: `${lineAt(pin)}%` }} />
          </>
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
          <span key={share}>{clock(Math.round(trip.startTime + share * (trip.endTime - trip.startTime)), zone)}</span>
        ))}
      </div>
      {derived && <p className="speed-chart-times">Calculated from time and distance</p>}
    </div>
  )
}
