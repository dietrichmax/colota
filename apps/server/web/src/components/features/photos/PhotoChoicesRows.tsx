/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useSealedList } from "../../../hooks/useSealedList.ts"
import { PHOTO_CHOICES } from "../../../photos/photoChoices.ts"
import { HiddenPhotosRow } from "./HiddenPhotosRow.tsx"
import { UploadLocationRow } from "./UploadLocationRow.tsx"

type Props = { recoveryKey: Uint8Array; uploads: boolean; onHidden: () => void }

/** What the user chose for their photos: the location of uploaded ones, only when the key `uploads`, and the hidden. */
export function PhotoChoicesRows({ recoveryKey, uploads, onHidden }: Props) {
  const { list, failed, change } = useSealedList(PHOTO_CHOICES, recoveryKey)
  return (
    <>
      {uploads && list && <UploadLocationRow addsLocation={list.addsLocation} change={change} />}
      <HiddenPhotosRow hidden={list?.hidden.size ?? 0} failed={failed} onShow={onHidden} />
    </>
  )
}
