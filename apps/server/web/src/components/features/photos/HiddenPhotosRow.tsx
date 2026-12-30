/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useSealedList } from "../../../hooks/useSealedList.ts"
import { PHOTO_CHOICES } from "../../../photos/photoChoices.ts"
import { Button } from "../../ui/Button.tsx"
import { Row } from "../../ui/Rows.tsx"

/** How many photos the user hid, with the way to them; nothing while none are. */
export function HiddenPhotosRow({ recoveryKey, onShow }: { recoveryKey: Uint8Array; onShow: () => void }) {
  const { list, failed } = useSealedList(PHOTO_CHOICES, recoveryKey)
  if (!failed && !list?.hidden.size) return null
  return (
    <Row label="Hidden photos">
      <span className="row-value">{failed ? "couldn't be loaded" : list?.hidden.size.toLocaleString()}</span>
      {!failed && (
        <Button variant="plain" aria-label="Show the hidden photos" onClick={onShow}>
          Show
        </Button>
      )}
    </Row>
  )
}
