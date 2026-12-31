/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useRef, useState } from "react"
import type { Photo } from "../api/immich.ts"
import { countText } from "../components/features/photos/photoText.ts"
import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import {
  changePhotoChoices,
  PHOTO_CHOICES,
  type PhotoChoices,
  withAdded,
  withHidden,
  withoutAdded,
  withShown
} from "../photos/photoChoices.ts"
import type { ShownPhoto } from "../photos/photosByEntry.ts"
import { dateTaken, monthOf } from "../photos/photosByVisit.ts"
import { ListTooLong } from "../utils/sealedList.ts"
import type { EditNote } from "./useTripEdits.ts"

/**
 * The photo choices as `read`, or as the last change here left them until they are read again. `change` and `add`
 * throw when they fail. `hide` hides a photo, or takes one the user added out of its place. It says in a note how it
 * went, with Undo, and is false when it didn't work.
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

  const note = (message: string, undo?: () => void) => setNote({ key: `photo-${Date.now()}`, message, undo })

  /** Makes a change and offers `undo` for it in a note. */
  async function changeWithUndo(
    message: string,
    edit: (list: PhotoChoices) => PhotoChoices,
    undo: (list: PhotoChoices) => PhotoChoices
  ) {
    await change(edit)
    const undoIt = async () => {
      setNote(null)
      await change(undo).catch(() => note("Undo didn't work. Try again.", undoIt))
    }
    note(message, undoIt)
  }

  const adding = (place: NamedPlace, photos: readonly Photo[]) => (list: PhotoChoices) =>
    withAdded(
      list,
      place.id,
      photos.map((photo) => ({ photo: photo.id, month: monthOf(dateTaken(photo)) }))
    )
  const removing = (place: NamedPlace, photos: readonly Photo[]) => (list: PhotoChoices) =>
    withoutAdded(
      list,
      place.id,
      photos.map(({ id }) => id)
    )

  const add = (place: NamedPlace, photos: readonly Photo[]) =>
    changeWithUndo(`${countText(photos.length)} added`, adding(place, photos), removing(place, photos))

  async function hide(photo: ShownPhoto): Promise<boolean> {
    const { id, addedTo } = photo
    try {
      if (addedTo) await changeWithUndo("Photo removed", removing(addedTo, [photo]), adding(addedTo, [photo]))
      else {
        await changeWithUndo(
          "Photo hidden",
          (list) => withHidden(list, id),
          (list) => withShown(list, id)
        )
      }
      return true
    } catch (error) {
      note(
        addedTo
          ? "Removing the photo didn't work. Try again."
          : error instanceof ListTooLong
            ? "You can't hide more photos. Show some again under Settings › Photos."
            : "Hiding the photo didn't work. Try again."
      )
      return false
    }
  }

  const current = !read || changed?.from === read ? changed?.list : null
  return { choices: current ?? read ?? PHOTO_CHOICES.empty, change, add, hide }
}
