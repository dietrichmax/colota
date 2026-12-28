/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useRef, useState } from "react"
import { yearNote } from "../../../history/exportFile.ts"
import type { DateRange } from "../../../history/range.ts"
import type { TrackPoint } from "../../../history/timeline.ts"
import type { MoveToTrash, TrashEntry } from "../../../history/trash.ts"
import type { Trip } from "../../../../../../../packages/shared/src/trips.ts"
import { rangeText } from "../../../utils/dates.ts"
import { IconButton } from "../../ui/IconButton.tsx"
import { ClockIcon, MoreIcon, TrashIcon, UploadIcon } from "../../ui/icons.tsx"
import { Menu } from "../../ui/Menu.tsx"
import { ExportDialog } from "./ExportButton.tsx"
import { TrashDialog } from "./TrashDialog.tsx"

type Props = {
  range: DateRange
  today: string
  points: number
  /** The trips to export from here on a phone, whose header has no room for Export; left out beside its button. */
  trips?: Trip<TrackPoint>[]
  send: MoveToTrash
  onMoved: (entry: TrashEntry) => void
  onTimeSpan: () => void
}

/** More: moving the shown dates to the trash, or a part of a single day, and on a phone Export. Off without points. */
export function DayMenu({ range: shown, today, points, trips, send, onMoved, onTimeSpan }: Props) {
  const [asking, setAsking] = useState(false)
  const exporting = useRef<HTMLDialogElement>(null)
  const note = yearNote(shown)
  // This week and this month reach past today, which holds no points yet.
  const range = { from: shown.from, to: shown.to > today ? today : shown.to }
  const single = shown.from === shown.to
  const day = { label: single ? "Move day to trash…" : "Move days to trash…", icon: <TrashIcon /> }
  const span = { label: "Move time span to trash…", icon: <ClockIcon />, onSelect: onTimeSpan }
  const save = {
    label: "Export",
    sub: note,
    icon: <UploadIcon />,
    disabled: Boolean(note) || !trips?.length,
    onSelect: () => exporting.current!.showModal()
  }

  return (
    <>
      <Menu
        label="More"
        trigger={(open) => (
          <IconButton
            label="More"
            aria-haspopup="dialog"
            disabled={points === 0}
            onClick={(event) => open(event.currentTarget)}
          >
            <MoreIcon />
          </IconButton>
        )}
        items={[...(trips ? [save] : []), ...(single ? [span] : []), { ...day, onSelect: () => setAsking(true) }]}
      />
      {trips && <ExportDialog ref={exporting} trips={trips} range={shown} today={today} />}
      {asking && (
        <TrashDialog
          title={single ? "Move this day to the trash?" : "Move these days to the trash?"}
          subtitle={rangeText(range, today)}
          content={{ kind: "days", ...range, points }}
          send={send}
          onMoved={onMoved}
          onClose={() => setAsking(false)}
        >
          {range.to === today && <p className="card-text">Points recorded later today still show.</p>}
        </TrashDialog>
      )}
    </>
  )
}
