/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useRef, useState } from "react"
import { moveToTrash, type TrashEntry } from "../../../api.ts"
import type { DateRange } from "../../../history/range.ts"
import { Button } from "../../ui/Button.tsx"
import { rangeText } from "../../../utils/dates.ts"
import { Dialog } from "../../ui/Dialog.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { IconButton } from "../../ui/IconButton.tsx"
import { MoreIcon, TrashIcon } from "../../ui/icons.tsx"
import { Menu } from "../../ui/Menu.tsx"

type Props = { range: DateRange; today: string; points: number; onMoved: (entry: TrashEntry) => void }

/** More beside Export: moving the shown dates to the trash, after a confirmation. Off without points. */
export function DayMenu({ range: shown, today, points, onMoved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [state, setState] = useState<"idle" | "moving" | "failed">("idle")
  // This week and this month reach past today, which holds no points yet and the server refuses.
  const range = { from: shown.from, to: shown.to > today ? today : shown.to }
  const single = shown.from === shown.to

  function confirm() {
    setState("idle")
    dialog.current!.showModal()
  }

  async function move() {
    setState("moving")
    const entry = await moveToTrash(range.from, range.to, points)
    if (!entry) return setState("failed")
    setState("idle")
    dialog.current?.close()
    onMoved(entry)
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
        items={[{ label: single ? "Move day to trash" : "Move days to trash", icon: <TrashIcon />, onSelect: confirm }]}
      />
      <Dialog
        ref={dialog}
        title={single ? "Move this day to the trash?" : "Move these days to the trash?"}
        subtitle={`${rangeText(range, today)} · ${points === 1 ? "1 point" : `${points.toLocaleString()} points`}`}
        busy={state === "moving"}
      >
        <p className="card-text">
          They are hidden here, in exports and in the app. You can restore them under Settings › Trash for 30 days, then
          your phone deletes them for good.
        </p>
        {range.to === today && <p className="card-text">Points recorded later today still show.</p>}
        {state === "failed" && <ErrorMessage>Moving to the trash didn't work. Try again.</ErrorMessage>}
        <div className="actions">
          <Button variant="plain" onClick={() => dialog.current!.close()} disabled={state === "moving"}>
            Cancel
          </Button>
          <Button variant="danger" disabled={state === "moving"} onClick={move}>
            {state === "moving" ? "Moving…" : "Move to trash"}
          </Button>
        </div>
      </Dialog>
    </>
  )
}
