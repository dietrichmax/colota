/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import type { DateRange } from "../../../history/range.ts"
import type { MoveToTrash, TrashEntry } from "../../../history/trash.ts"
import { rangeText } from "../../../utils/dates.ts"
import { IconButton } from "../../ui/IconButton.tsx"
import { ClockIcon, MoreIcon, TrashIcon } from "../../ui/icons.tsx"
import { Menu } from "../../ui/Menu.tsx"
import { TrashDialog } from "./TrashDialog.tsx"

type Props = {
  range: DateRange
  today: string
  points: number
  send: MoveToTrash
  onMoved: (entry: TrashEntry) => void
  onTimeSpan: () => void
}

/** More beside Export: moving the shown dates to the trash, or a part of a single day. Off without points. */
export function DayMenu({ range: shown, today, points, send, onMoved, onTimeSpan }: Props) {
  const [asking, setAsking] = useState(false)
  // This week and this month reach past today, which holds no points yet.
  const range = { from: shown.from, to: shown.to > today ? today : shown.to }
  const single = shown.from === shown.to
  const day = { label: single ? "Move day to trash…" : "Move days to trash…", icon: <TrashIcon /> }
  const span = { label: "Move time span to trash…", icon: <ClockIcon />, onSelect: onTimeSpan }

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
        items={[...(single ? [span] : []), { ...day, onSelect: () => setAsking(true) }]}
      />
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
