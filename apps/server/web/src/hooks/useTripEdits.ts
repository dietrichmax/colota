/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useState } from "react"
import { SignedOut } from "../api.ts"
import { editProblem } from "../components/features/history/tripText.ts"
import { type BoundaryEdit, TRIP_EDIT_LIST, type TripChange } from "../history/tripEditing.ts"
import { type TripEdit, withEdits } from "../../../../../packages/shared/src/tripEdits.ts"
import { useSealedList } from "./useSealedList.ts"

const NO_EDITS: TripEdit[] = []

/**
 * The account's trip edits, none while they load or when they don't open (`failed`), and `store`, which writes edits at
 * the current second, so they count over any stored before, and throws when that fails. `ready` is false until the list
 * opened, since nothing should write over a list it couldn't read; `storing` is true while a store runs, so a second
 * click can wait for it.
 */
export function useTripEdits(recoveryKey: Uint8Array, onSignedOut: () => void) {
  const { list, failed, change } = useSealedList(TRIP_EDIT_LIST, recoveryKey, onSignedOut)
  const [storing, setStoring] = useState(false)
  const store = useCallback(
    async (edits: BoundaryEdit[]) => {
      const at = Math.floor(Date.now() / 1000)
      setStoring(true)
      try {
        await change((list) =>
          withEdits(
            list,
            edits.map((edit) => ({ ...edit, at }))
          )
        )
      } catch (error) {
        if (error instanceof SignedOut) onSignedOut()
        throw error
      } finally {
        setStoring(false)
      }
    },
    [change, onSignedOut]
  )
  return { edits: list?.edits ?? NO_EDITS, ready: list !== null, storing, failed, store }
}

export type EditNote = { key: string; message: string; undo?: () => void }

/**
 * Stores `change` and says so in a note with Undo, which stores each boundary's action from before; true once stored.
 * A failure says why, and an undo that fails offers itself again.
 */
export async function storeWithUndo(
  store: (edits: BoundaryEdit[]) => Promise<void>,
  change: TripChange,
  message: string,
  show: (note: EditNote | null) => void
): Promise<boolean> {
  const failed = (error: unknown, undo?: () => void) =>
    show({ key: `edit-${Date.now()}`, message: editProblem(error), undo })
  try {
    await store(change.edits)
  } catch (error) {
    failed(error)
    return false
  }
  const undo = async () => {
    show(null)
    await store(change.undo).catch((error: unknown) => failed(error, undo))
  }
  show({ key: `edit-${Date.now()}`, message, undo })
  return true
}
