/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { ErrorMessage } from "../../ui/ErrorMessage.tsx"

export function UnreadableNote({ count, single }: { count: number; single: boolean }) {
  if (count === 0) return null
  return (
    <ErrorMessage>
      {count === 1 ? "1 part" : `${count} parts`} of your history around {single ? "this day" : "these days"} couldn't
      be opened, so some points may be missing.
    </ErrorMessage>
  )
}
