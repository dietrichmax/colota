/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useRef, useState } from "react"
import type { Photo } from "../api/immich.ts"
import { changePhotoChoices, PHOTO_CHOICES, type PhotoChoices, withHidden, withShown } from "../photos/photoChoices.ts"
import { ListTooLong } from "../utils/sealedList.ts"
import type { EditNote } from "./useTripEdits.ts"

/**
 * The photo choices as `read`, or as the last change here left them until they are read again. `change` throws when it fails. `hide` says in a
 * note how it went, with Undo, and is false when it didn't work.
 */
export function usePhotoChoices(
  recoveryKey: Uint8Array,
  read: PhotoChoices | undefined,
  setNote: (note: EditNote | null) => void
) {
  const [changed, setChanged] = useState<{ from?: PhotoChoices; list: PhotoChoices } | null>(null)
  // As read by the time a change is stored, which an Undo from before a new read may be.
  const latest = useRef(read)
  if (read) latest.current = read
  const change = useCallback(
    async (edit: (list: PhotoChoices) => PhotoChoices) => {
      const list = await changePhotoChoices(recoveryKey, edit)
      setChanged({ from: latest.current, list })
    },
    [recoveryKey]
  )

  async function hide({ id }: Photo): Promise<boolean> {
    const note = (message: string, undo?: () => void) => setNote({ key: `photo-${Date.now()}`, message, undo })
    const undo = async () => {
      setNote(null)
      await change((list) => withShown(list, id)).catch(() => note("Undo didn't work. Try again.", undo))
    }
    try {
      await change((list) => withHidden(list, id))
    } catch (error) {
      note(
        error instanceof ListTooLong
          ? "You can't hide more photos. Show some again under Settings › Photos."
          : "Hiding the photo didn't work. Try again."
      )
      return false
    }
    note("Photo hidden", undo)
    return true
  }

  const current = !read || changed?.from === read ? changed?.list : null
  return { choices: current ?? read ?? PHOTO_CHOICES.empty, change, hide }
}
