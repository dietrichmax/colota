/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { Button } from "../../ui/Button.tsx"
import { Row } from "../../ui/Rows.tsx"

/** How many photos the user hid, with the way to them; nothing while none are. */
export function HiddenPhotosRow({ hidden, failed, onShow }: { hidden: number; failed: boolean; onShow: () => void }) {
  if (!failed && !hidden) return null
  return (
    <Row label="Hidden photos">
      <span className="row-value">{failed ? "couldn't be loaded" : hidden.toLocaleString()}</span>
      {!failed && (
        <Button variant="plain" aria-label="Show the hidden photos" onClick={onShow}>
          Show
        </Button>
      )}
    </Row>
  )
}
