/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useMemo, useState } from "react"
import { longDate } from "../../../utils/dates.ts"
import type { Point } from "../../../history/points.ts"
import { pointsIn, type TimeSpan } from "../../../history/timeSpan.ts"
import type { MoveToTrash, TrashEntry } from "../../../history/trash.ts"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { TextField } from "../../ui/TextField.tsx"
import { TrashDialog } from "./TrashDialog.tsx"
import "./TimeSpanDialog.css"

type Props = {
  date: string
  points: Point[]
  span: TimeSpan
  send: MoveToTrash
  onMoved: (entry: TrashEntry) => void
  onClose: () => void
}

/** Picks a part of a day by two clock times, both minutes included, and moves its points to the trash. */
export function TimeSpanDialog({ date, points, span, send, onMoved, onClose }: Props) {
  const [from, setFrom] = useState(span.from)
  const [to, setTo] = useState(span.to)
  const content = useMemo(() => pointsIn(points, span, from, to), [points, span, from, to])

  return (
    <TrashDialog
      title={span.visit ? "Move this visit to the trash?" : "Move a time span to the trash?"}
      subtitle={longDate(date)}
      content={content}
      send={send}
      onMoved={onMoved}
      onClose={onClose}
    >
      {span.visit && span.visit.trips > 0 && (
        <p className="card-text">
          {span.visit.trips === 1
            ? "Includes the trip next to it, because it shows where you were."
            : "Includes the trips there and back, because they show where you were."}
        </p>
      )}
      <div className="range-fields time-span">
        <TextField label="From" type="time" value={from} onChange={(event) => setFrom(event.target.value)} />
        <TextField label="To" type="time" value={to} onChange={(event) => setTo(event.target.value)} />
      </div>
      {!content && to && from > to && <ErrorMessage>The end is before the start.</ErrorMessage>}
    </TrashDialog>
  )
}
