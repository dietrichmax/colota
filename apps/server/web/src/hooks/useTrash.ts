/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useMemo, useRef } from "react"
import { restoreTrash } from "../api/history.ts"
import { type TrashContent, type TrashEntry, trashMover } from "../history/trash.ts"
import type { EditNote } from "./useTripEdits.ts"

type Day = { hide: (entry: TrashEntry) => void; show: (id: string) => void }

/**
 * Moving points of the shown `day` to the trash: `send` stores the entry for a dialog, which shows a failure itself,
 * `moved` hides its points with a note that offers Undo, and `move` does both without a dialog. `undone` runs once
 * Undo worked.
 */
export function useTrash(recoveryKey: Uint8Array, day: Day, setNote: (note: EditNote | null) => void) {
  const send = useMemo(() => trashMover(recoveryKey), [recoveryKey])
  const moving = useRef(false)
  // Undo can come after more was moved.
  const shown = useRef(day)
  shown.current = day

  function moved(entry: TrashEntry, message: string, undone?: () => void) {
    shown.current.hide(entry)
    setNote({
      key: entry.id,
      message,
      undo: async () => {
        setNote(null)
        if (!(await restoreTrash(entry.id))) {
          return setNote({ key: `${entry.id}-failed`, message: "Undo didn't work. Restore it under Settings › Trash." })
        }
        shown.current.show(entry.id)
        undone?.()
      }
    })
  }

  /** Null when it didn't work, which the note says, or while another one runs. */
  async function move(content: TrashContent, message: string, undone?: () => void): Promise<TrashEntry | null> {
    if (moving.current) return null
    moving.current = true
    const entry = await send(content).finally(() => (moving.current = false))
    if (entry) moved(entry, message, undone)
    else setNote({ key: `trash-${Date.now()}`, message: "Moving to the trash didn't work. Try again." })
    return entry
  }

  return { send, moved, move }
}
