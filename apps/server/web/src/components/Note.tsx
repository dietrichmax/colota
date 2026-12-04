/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import { LockIcon } from "./icons.tsx"
import "./Note.css"

export function Note({ children }: { children: ReactNode }) {
  return (
    <div className="note" role="note">
      <span className="note-icon">
        <LockIcon />
      </span>
      <p>{children}</p>
    </div>
  )
}
