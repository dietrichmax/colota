/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { Note } from "../../ui/Note.tsx"

export function LoopbackNote() {
  return (
    <Note>
      To connect a phone, open Colota Server at an address the phone can reach. {location.hostname} only works on this
      computer.
    </Note>
  )
}
